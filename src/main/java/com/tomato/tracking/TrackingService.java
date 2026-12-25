package com.tomato.tracking;

import java.time.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.geo.Point;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

@Service
public class TrackingService {
    private static final Map<String, String> LABELS = Map.of(
        "PLACED", "Order placed", "ACCEPTED", "Kitchen accepted", "READY", "Ready for pickup",
        "PICKED_UP", "On the way", "DELIVERED", "Delivered", "CANCELLED", "Cancelled");

    private final JdbcTemplate db;
    private final EventHub hub;
    private final StringRedisTemplate redis;
    private final double centerLat, centerLng;
    private final Map<String, Integer> lastEta = new HashMap<>();

    TrackingService(JdbcTemplate db, EventHub hub, StringRedisTemplate redis,
            @Value("${app.demo-center-lat:12.9716}") double centerLat,
            @Value("${app.demo-center-lng:77.5946}") double centerLng) {
        this.db = db;
        this.hub = hub;
        this.redis = redis;
        this.centerLat = centerLat;
        this.centerLng = centerLng;
    }

    public Map<String, Object> snapshot(String orderId) {
        var rows = db.queryForList("""
            SELECT o.id, o.customer_id, o.restaurant_id, o.rider_id, o.status, o.payment_status,
                   o.total, o.created_at::text, o.updated_at::text, o.delivery_address, o.notes,
                   o.delivery_lat, o.delivery_lng, o.rider_lat, o.rider_lng, o.prep_minutes,
                   o.eta_minutes,
                   EXTRACT(EPOCH FROM (now() - o.created_at)) / 60.0 AS age_minutes,
                   EXTRACT(EPOCH FROM (now() - o.updated_at)) / 60.0 AS since_update_minutes,
                   (SELECT te.note FROM tracking_events te WHERE te.order_id = o.id
                      AND te.note IS NOT NULL AND te.note <> '' ORDER BY te.id DESC LIMIT 1) AS latest_note,
                   r.name AS restaurant_name, r.address AS restaurant_address,
                   r.accent AS restaurant_accent, r.lat AS restaurant_lat, r.lng AS restaurant_lng,
                   c.name AS customer_name, u.name AS rider_name
            FROM orders o
            LEFT JOIN restaurants r ON r.id = o.restaurant_id
            LEFT JOIN users c ON c.id = o.customer_id
            LEFT JOIN users u ON u.id = o.rider_id
            WHERE o.id = ?
            """, orderId);
        if (rows.isEmpty()) return null;
        var o = rows.get(0);

        Double restLat = d(o.get("restaurant_lat")), restLng = d(o.get("restaurant_lng"));
        if (restLat == null || restLng == null) {
            Point geo = redisPosition((String) o.get("restaurant_id"));
            restLat = geo == null ? centerLat : geo.getY();
            restLng = geo == null ? centerLng : geo.getX();
            o.put("restaurant_name", o.get("restaurant_name") == null ? o.get("restaurant_id") : o.get("restaurant_name"));
        }
        Double custLat = d(o.get("delivery_lat")), custLng = d(o.get("delivery_lng"));
        if (custLat == null || custLng == null) { custLat = restLat; custLng = restLng; }
        Double riderLat = d(o.get("rider_lat")), riderLng = d(o.get("rider_lng"));

        double r2c = restLat != null && restLng != null ? EtaCalculator.haversineKm(restLat, restLng, custLat, custLng) : 0;
        double rider2rest = riderLat != null && riderLng != null && restLat != null
            ? EtaCalculator.haversineKm(riderLat, riderLng, restLat, restLng) : 0;
        double rider2cust = riderLat != null && riderLng != null
            ? EtaCalculator.haversineKm(riderLat, riderLng, custLat, custLng) : r2c;

        int prep = o.get("prep_minutes") == null ? EtaCalculator.DEFAULT_PREP_MINUTES : ((Number) o.get("prep_minutes")).intValue();
        String delayReason = DelayReason.diagnose((String) o.get("status"), (String) o.get("payment_status"),
            o.get("rider_id") != null, num(o.get("age_minutes")), num(o.get("since_update_minutes")),
            prep, r2c, (String) o.get("latest_note"));
        // Kitchen prep partly elapses while the customer waits.
        if (o.get("updated_at") != null && List.of("PLACED", "ACCEPTED").contains(o.get("status"))) {
            try {
                long elapsed = Duration.between(OffsetDateTime.parse((String) o.get("updated_at")), Instant.now()).toMinutes();
                prep = Math.max(0, prep - (int) elapsed);
            } catch (Exception ignored) { /* keep prep */ }
        }
        int eta = EtaCalculator.estimateMinutes((String) o.get("status"), r2c, rider2rest, rider2cust, prep);

        double remainingKm = switch ((String) o.get("status")) {
            case "PICKED_UP" -> rider2cust;
            case "READY" -> rider2rest + r2c;
            case "DELIVERED", "CANCELLED" -> 0;
            default -> r2c;
        };

        var route = new ArrayList<Map<String, Object>>();
        if (restLat != null && restLng != null) route.add(point("Restaurant", restLat, restLng));
        if (riderLat != null && riderLng != null && o.get("rider_id") != null)
            route.add(point("Rider", riderLat, riderLng));
        route.add(point("Delivery", custLat, custLng));

        o.remove("age_minutes");
        o.remove("since_update_minutes");
        o.remove("latest_note");
        var out = new LinkedHashMap<String, Object>(o);
        out.put("items", db.queryForList("""
            SELECT menu_item_id, name, unit_price, quantity, accent
            FROM order_items WHERE order_id=? ORDER BY id
            """, orderId));
        out.put("eta_minutes", eta);
        out.put("remaining_km", Math.round(remainingKm * 10) / 10.0);
        out.put("delayed", !DelayReason.NONE.equals(delayReason));
        out.put("delay_reason", delayReason);
        out.put("delay_reason_label", DelayReason.label(delayReason));
        out.put("route", route);
        out.put("timeline", timeline(orderId, o));
        out.put("at", Instant.now().toString());
        return out;
    }

    private List<Map<String, Object>> timeline(String orderId, Map<String, Object> order) {
        var events = db.queryForList("""
            SELECT status, lat, lng, eta_minutes, note, created_at::text
            FROM tracking_events WHERE order_id=? ORDER BY id
            """, orderId);
        if (events.isEmpty()) {
            return List.of(Map.of("status", order.get("status"),
                "label", LABELS.getOrDefault(String.valueOf(order.get("status")), String.valueOf(order.get("status"))),
                "at", Objects.toString(order.get("updated_at"), Objects.toString(order.get("created_at"), ""))));
        }
        var list = new ArrayList<Map<String, Object>>();
        for (var e : events) {
            var m = new LinkedHashMap<String, Object>(e);
            m.put("label", LABELS.getOrDefault(String.valueOf(e.get("status")), String.valueOf(e.get("status"))));
            list.add(m);
        }
        return list;
    }

    /** Persists ETA, emits to the order's SSE subscribers and notifies role dashboards. */
    public void publishOrder(String orderId) {
        var snap = snapshot(orderId);
        if (snap == null) return;
        int eta = (int) snap.get("eta_minutes");
        db.update("UPDATE orders SET eta_minutes=? WHERE id=?", eta, orderId);
        lastEta.put(orderId, eta);
        hub.send("order:" + orderId, "snapshot", snap);
        hub.broadcastRoles("orders_changed", Map.of(
            "order_id", orderId, "status", snap.get("status"),
            "payment_status", snap.get("payment_status"), "eta_minutes", eta,
            "rider_id", Objects.toString(snap.get("rider_id"), ""),
            "restaurant_id", snap.get("restaurant_id"), "at", snap.get("at")));
    }

    public void publishOffers(String riderId) {
        hub.send("rider:" + riderId, "offers_changed", Map.of("at", Instant.now().toString()));
    }

    public void record(String orderId, String status, Double lat, Double lng, String note) {
        var snap = snapshot(orderId);
        if (snap == null) return;
        db.update("INSERT INTO tracking_events(order_id, status, lat, lng, eta_minutes, note) VALUES (?,?,?,?,?,?)",
            orderId, status, lat, lng, snap.get("eta_minutes"), note);
    }

    /** Re-publishes active orders when prep time elapses so live ETAs tick down smoothly. */
    @Scheduled(fixedDelay = 10000)
    public void refreshActiveEtas() {
        var active = db.queryForList("""
            SELECT id FROM orders WHERE status IN ('PLACED','ACCEPTED','READY','PICKED_UP')
            """, String.class);
        for (String id : active) {
            var snap = snapshot(id);
            if (snap == null) continue;
            int eta = (int) snap.get("eta_minutes");
            if (!Objects.equals(lastEta.get(id), eta)) {
                db.update("UPDATE orders SET eta_minutes=? WHERE id=?", eta, id);
                lastEta.put(id, eta);
                hub.send("order:" + id, "snapshot", snap);
            }
        }
    }

    private Point redisPosition(String id) {
        if (id == null) return null;
        try {
            var pos = redis.opsForGeo().position("geo:restaurants", id);
            return pos == null || pos.isEmpty() ? null : pos.get(0);
        } catch (Exception e) { return null; }
    }

    private static Map<String, Object> point(String label, double lat, double lng) {
        return Map.of("label", label, "lat", lat, "lng", lng);
    }

    private static Double d(Object v) {
        return v instanceof Number n ? n.doubleValue() : null;
    }

    private static double num(Object v) {
        return v instanceof Number n ? n.doubleValue() : 0;
    }
}
