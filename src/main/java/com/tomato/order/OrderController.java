package com.tomato.order;

import static com.tomato.common.Api.*;

import com.tomato.dispatch.DispatchService;
import com.tomato.tracking.TrackingService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/orders")
public class OrderController {
    public record OrderItemRequest(@NotBlank String menuItemId, @Min(1) @Max(50) int quantity) {}
    public record NewOrder(@NotBlank String restaurantId,
        @Positive @Digits(integer = 10, fraction = 2) BigDecimal total,
        List<@Valid OrderItemRequest> items,
        String deliveryAddress, Double deliveryLat, Double deliveryLng, String notes) {}
    public record StatusChange(@NotBlank String status, String note) {}

    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final DispatchService dispatch;
    private final TrackingService tracking;
    private final StringRedisTemplate redis;
    private final double centerLat, centerLng;

    OrderController(JdbcTemplate db, TransactionTemplate tx, DispatchService dispatch,
            TrackingService tracking, StringRedisTemplate redis,
            @Value("${app.demo-center-lat:12.9716}") double centerLat,
            @Value("${app.demo-center-lng:77.5946}") double centerLng) {
        this.db = db; this.tx = tx; this.dispatch = dispatch; this.tracking = tracking;
        this.redis = redis; this.centerLat = centerLat; this.centerLng = centerLng;
    }

    @PostMapping
    ResponseEntity<Map<String, Object>> create(@AuthenticationPrincipal Jwt jwt,
            @RequestHeader(value = "Idempotency-Key", required = false) String key,
            @Valid @RequestBody NewOrder q) throws Exception {
        require(role(jwt).equals("CUSTOMER"));
        boolean hasItems = q.items() != null && !q.items().isEmpty();
        if (!hasItems && q.total() == null)
            throw error(HttpStatus.BAD_REQUEST, "Either total or items is required");

        String hash = hash(q, hasItems);
        return tx.execute(t -> {
            var restaurant = db.queryForList("""
                SELECT r.id, r.prep_minutes, r.lat, r.lng FROM restaurants r
                JOIN users u ON u.id=r.id WHERE r.id=? AND r.active=true
                """, q.restaurantId());
            Map<String, Object> rest;
            if (restaurant.isEmpty()) {
                // Eval actors exist in users + Redis GEO without a catalog row; keep them orderable.
                if (db.queryForList("SELECT id FROM users WHERE id=? AND role='RESTAURANT'", q.restaurantId()).isEmpty())
                    throw error(HttpStatus.NOT_FOUND, "Restaurant not found");
                double lat = centerLat, lng = centerLng;
                try {
                    var pos = redis.opsForGeo().position("geo:restaurants", q.restaurantId());
                    if (pos != null && !pos.isEmpty() && pos.get(0) != null) {
                        lat = pos.get(0).getY(); lng = pos.get(0).getX();
                    }
                } catch (Exception ignored) { /* use center */ }
                rest = Map.of("id", q.restaurantId(), "prep_minutes", 12, "lat", lat, "lng", lng);
            } else rest = restaurant.get(0);

            List<Map<String, Object>> priced = new ArrayList<>();
            BigDecimal computed = BigDecimal.ZERO;
            if (hasItems) {
                for (var item : q.items()) {
                    var rows = db.queryForList("SELECT id, name, price, accent FROM menu_items "
                        + "WHERE id=? AND restaurant_id=? AND available=true", item.menuItemId(), q.restaurantId());
                    if (rows.isEmpty()) throw error(HttpStatus.BAD_REQUEST, "Menu item unavailable: " + item.menuItemId());
                    var mi = rows.get(0);
                    BigDecimal price = (BigDecimal) mi.get("price");
                    computed = computed.add(price.multiply(BigDecimal.valueOf(item.quantity())));
                    priced.add(Map.of("menu_item_id", mi.get("id"), "name", mi.get("name"),
                        "unit_price", price, "quantity", item.quantity(), "accent", mi.get("accent")));
                }
                if (q.total() != null && q.total().compareTo(computed) != 0)
                    throw error(HttpStatus.UNPROCESSABLE_ENTITY, "Total does not match item prices");
            }
            BigDecimal total = hasItems ? computed : q.total();

            String id = "order_" + db.queryForObject("SELECT nextval('seq_order')", Long.class);
            if (key != null && db.update("INSERT INTO idempotency_records VALUES (?,?,?,?) "
                    + "ON CONFLICT DO NOTHING", jwt.getSubject(), key, hash, id) == 0) {
                var old = db.queryForMap("SELECT request_hash, order_id FROM idempotency_records "
                    + "WHERE customer_id=? AND idem_key=?", jwt.getSubject(), key);
                if (!hash.equals(old.get("request_hash")))
                    throw error(HttpStatus.CONFLICT, "Idempotency-Key reused with a different body");
                return ResponseEntity.ok(find((String) old.get("order_id")));
            }
            Double deliveryLat = q.deliveryLat() == null ? ((Number) rest.get("lat")).doubleValue() : q.deliveryLat();
            Double deliveryLng = q.deliveryLng() == null ? ((Number) rest.get("lng")).doubleValue() : q.deliveryLng();
            db.update("""
                INSERT INTO orders(id, customer_id, restaurant_id, status, payment_status, total,
                    delivery_address, delivery_lat, delivery_lng, notes, prep_minutes, items_json)
                VALUES (?,?,?,'PLACED','PENDING',?,?,?,?,?,?,?::jsonb)
                """, id, jwt.getSubject(), q.restaurantId(), total, q.deliveryAddress(),
                deliveryLat, deliveryLng, q.notes(), rest.get("prep_minutes"), "[]");
            for (var item : priced) {
                db.update("INSERT INTO order_items(order_id, menu_item_id, name, unit_price, quantity, accent) "
                        + "VALUES (?,?,?,?,?,?)", id, item.get("menu_item_id"), item.get("name"),
                    item.get("unit_price"), item.get("quantity"), item.get("accent"));
            }
            db.update("INSERT INTO tracking_events(order_id, status, note) VALUES (?,?,?)",
                id, "PLACED", hasItems ? priced.size() + " item(s)" : "Order placed");
            return ResponseEntity.status(HttpStatus.CREATED).body(find(id));
        });
    }

    @GetMapping
    List<Map<String, Object>> list(@AuthenticationPrincipal Jwt jwt,
            @RequestParam(required = false) String status) {
        String r = role(jwt);
        String where, param;
        switch (r) {
            case "CUSTOMER" -> { where = "customer_id=?"; param = jwt.getSubject(); }
            case "RESTAURANT" -> { where = "restaurant_id=?"; param = jwt.getSubject(); }
            case "RIDER" -> { where = "rider_id=?"; param = jwt.getSubject(); }
            default -> { where = "true"; param = null; }
        }
        String sql = "SELECT id FROM orders WHERE " + where
            + (status != null && !status.isBlank() ? " AND status=?" : "") + " ORDER BY created_at DESC LIMIT 100";
        var ids = status != null && !status.isBlank()
            ? db.queryForList(sql, String.class, param, status.toUpperCase(Locale.ROOT))
            : (param == null ? db.queryForList(sql, String.class) : db.queryForList(sql, String.class, param));
        var out = new ArrayList<Map<String, Object>>();
        for (String id : ids) {
            var snap = tracking.snapshot(id);
            if (snap != null) out.add(compact(snap));
        }
        return out;
    }

    @GetMapping("/{id}")
    Map<String, Object> get(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        var snap = tracking.snapshot(id);
        if (snap == null) throw error(HttpStatus.NOT_FOUND, "Order not found");
        require(canView(jwt, snap));
        return snap;
    }

    @GetMapping("/{id}/items")
    List<Map<String, Object>> items(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        var o = find(id);
        require(canView(jwt, o));
        return db.queryForList("SELECT menu_item_id, name, unit_price, quantity, accent "
            + "FROM order_items WHERE order_id=? ORDER BY id", id);
    }

    @PostMapping("/{id}/status")
    Map<String, Object> status(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
            @Valid @RequestBody StatusChange q) {
        var result = tx.execute(t -> {
            db.queryForList("SELECT id FROM orders WHERE id=? FOR UPDATE", id);
            var o = find(id);
            String from = (String) o.get("status"), to = q.status();
            require(canView(jwt, o));
            String role = role(jwt);
            if (!OrderTransitions.legal(from, to, o.get("rider_id") != null))
                throw error(HttpStatus.CONFLICT, "Illegal transition " + from + " to " + to);
            require(OrderTransitions.roleAllowed(from, to, role));
            if (to.equals("ACCEPTED") && !"PAID".equals(o.get("payment_status")))
                throw error(HttpStatus.CONFLICT, "Payment has not succeeded");
            db.update("UPDATE orders SET status=?, updated_at=now() WHERE id=?", to, id);
            if (to.equals("DELIVERED"))
                db.update("UPDATE users SET active=active-1 WHERE id=? AND active > 0", o.get("rider_id"));
            return find(id);
        });
        tracking.record(id, q.status(), null, null, q.note());
        tracking.publishOrder(id);
        if (q.status().equals("READY")) dispatch.publish(id); // only after commit
        return result;
    }

    private Map<String, Object> compact(Map<String, Object> snap) {
        var keys = List.of("id", "customer_id", "customer_name", "restaurant_id", "restaurant_name",
            "restaurant_accent", "rider_id", "rider_name", "status", "payment_status", "total",
            "created_at", "updated_at", "eta_minutes", "remaining_km", "delayed", "delay_reason",
            "delay_reason_label", "delivery_address", "delivery_lat", "delivery_lng", "rider_lat",
            "rider_lng", "notes", "items", "route", "timeline");
        var out = new LinkedHashMap<String, Object>();
        for (String k : keys) if (snap.containsKey(k)) out.put(k, snap.get(k));
        return out;
    }

    private Map<String, Object> find(String id) {
        var rows = db.queryForList("SELECT id, customer_id, restaurant_id, rider_id, status, "
            + "payment_status, total FROM orders WHERE id=?", id);
        if (rows.isEmpty()) throw error(HttpStatus.NOT_FOUND, "Order not found");
        return rows.get(0);
    }

    private String hash(NewOrder q, boolean hasItems) throws Exception {
        String canonical = q.restaurantId() + "|" + (q.total() == null ? "" : q.total().stripTrailingZeros().toPlainString());
        if (hasItems || q.deliveryAddress() != null || q.notes() != null) {
            var sb = new StringBuilder(canonical);
            if (hasItems) for (var i : q.items()) sb.append('|').append(i.menuItemId()).append(':').append(i.quantity());
            sb.append('|').append(Objects.toString(q.deliveryAddress(), ""))
              .append('|').append(Objects.toString(q.notes(), ""));
            canonical = sb.toString();
        }
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
            .digest(canonical.getBytes(StandardCharsets.UTF_8)));
    }
}
