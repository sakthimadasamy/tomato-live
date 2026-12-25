package com.tomato.rider;

import static com.tomato.common.Api.*;

import com.tomato.tracking.EventHub;
import com.tomato.tracking.TrackingService;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.time.*;
import java.util.*;
import org.springframework.data.geo.Point;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
@RequestMapping("/api/riders/{id}")
public class RiderController {
    public record Location(@NotNull @DecimalMin("-85") @DecimalMax("85") Double lat,
        @NotNull @DecimalMin("-180") @DecimalMax("180") Double lng) {}

    private final JdbcTemplate db;
    private final StringRedisTemplate redis;
    private final TrackingService tracking;
    private final EventHub hub;

    RiderController(JdbcTemplate db, StringRedisTemplate redis, TrackingService tracking, EventHub hub) {
        this.db = db; this.redis = redis; this.tracking = tracking; this.hub = hub;
    }

    private void own(Jwt jwt, String id) {
        require(role(jwt).equals("RIDER") && jwt.getSubject().equals(id));
    }

    @PostMapping("/location")
    Map<String, Object> location(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
            @Valid @RequestBody Location q) {
        own(jwt, id);
        redis.opsForGeo().add("geo:riders", new Point(q.lng, q.lat), id);
        // key expires after 60 s, which makes the rider OFFLINE
        redis.opsForValue().set("seen:" + id, Instant.now().toString(), Duration.ofSeconds(60));
        var active = db.queryForList("SELECT id FROM orders WHERE rider_id=? AND status IN ('READY','PICKED_UP')",
            String.class, id);
        for (String orderId : active) {
            db.update("UPDATE orders SET rider_lat=?, rider_lng=? WHERE id=?", q.lat(), q.lng(), orderId);
            tracking.publishOrder(orderId);
        }
        var out = new LinkedHashMap<String, Object>();
        out.put("status", "ONLINE");
        out.put("active_order_id", active.isEmpty() ? null : active.get(0));
        out.put("lat", q.lat());
        out.put("lng", q.lng());
        return out;
    }

    @GetMapping("/status")
    Map<String, Object> status(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        own(jwt, id);
        var u = db.queryForList("SELECT capacity, active, name FROM users WHERE id=?", id);
        boolean online = Boolean.TRUE.equals(redis.hasKey("seen:" + id));
        var earnings = db.queryForObject("SELECT coalesce(sum(total),0) FROM orders "
            + "WHERE rider_id=? AND status='DELIVERED'", BigDecimal.class, id);
        var out = new LinkedHashMap<String, Object>();
        out.put("online", online);
        if (!u.isEmpty()) {
            out.put("capacity", ((Number) u.get(0).get("capacity")).intValue());
            out.put("active", ((Number) u.get(0).get("active")).intValue());
            out.put("name", u.get(0).get("name"));
        }
        out.put("deliveries", db.queryForObject("SELECT count(*) FROM orders WHERE rider_id=? AND status='DELIVERED'",
            Integer.class, id));
        out.put("earnings", earnings);
        return out;
    }

    @GetMapping("/offers")
    Map<String, Object> offers(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        own(jwt, id);
        var rows = db.queryForList("""
            SELECT f.id AS offer_id, f.order_id, f.expires_at::text, f.created_at::text,
                   o.status, o.payment_status, o.total, o.delivery_address,
                   o.delivery_lat, o.delivery_lng, o.eta_minutes,
                   coalesce(r.name, o.restaurant_id) AS restaurant_name, r.address AS restaurant_address,
                   coalesce(r.lat, o.delivery_lat) AS pickup_lat, coalesce(r.lng, o.delivery_lng) AS pickup_lng,
                   r.accent AS restaurant_accent
            FROM rider_offers f
            JOIN orders o ON o.id=f.order_id
            LEFT JOIN restaurants r ON r.id=o.restaurant_id
            WHERE f.rider_id=? AND f.status='PENDING' AND f.expires_at > now()
            ORDER BY f.created_at DESC
            """, id);
        var out = new ArrayList<Map<String, Object>>();
        for (var row : rows) {
            var m = new LinkedHashMap<String, Object>(row);
            try {
                long left = Duration.between(Instant.now(), OffsetDateTime.parse((String) row.get("expires_at")).toInstant()).toSeconds();
                m.put("seconds_left", Math.max(0, left));
            } catch (Exception ignored) { m.put("seconds_left", 30); }
            m.put("items", db.queryForList("SELECT name, quantity, unit_price FROM order_items WHERE order_id=? ORDER BY id",
                row.get("order_id")));
            out.add(m);
        }
        return Map.of("offers", out);
    }

    @PostMapping("/offers/{offerId}/accept")
    @Transactional // any failure below rolls back every step
    public Map<String, Object> accept(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
            @PathVariable String offerId) {
        own(jwt, id);
        var rows = db.queryForList("UPDATE rider_offers SET status='ACCEPTED' WHERE id=? AND rider_id=? "
            + "AND status='PENDING' AND expires_at > clock_timestamp() RETURNING order_id", offerId, id);
        if (rows.isEmpty()) throw error(HttpStatus.CONFLICT, "Offer expired or unavailable");
        String order = (String) rows.get(0).get("order_id");
        if (db.update("UPDATE orders SET rider_id=?, updated_at=now() WHERE id=? AND status='READY' "
                + "AND rider_id IS NULL", id, order) == 0)
            throw error(HttpStatus.CONFLICT, "Order already assigned");
        if (db.update("UPDATE users SET active=active+1 WHERE id=? AND active<capacity", id) == 0)
            throw error(HttpStatus.CONFLICT, "Rider is at capacity");
        // Other pending offers for the same order are no longer needed.
        db.update("UPDATE rider_offers SET status='DECLINED' WHERE order_id=? AND status='PENDING'", order);
        tracking.record(order, "ASSIGNED", null, null, "Rider accepted delivery");
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public void afterCommit() {
                tracking.publishOrder(order);
                hub.broadcastRoles("orders_changed", Map.of("order_id", order, "status", "READY",
                    "rider_id", id, "event", "rider_assigned", "at", Instant.now().toString()));
            }
        });
        return Map.of("offer_id", offerId, "order_id", order, "status", "ACCEPTED");
    }

    @GetMapping(value = "/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter stream(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        own(jwt, id);
        var emitter = hub.subscribe("rider:" + id);
        try { emitter.send(SseEmitter.event().name("ready").data(Map.of("rider_id", id))); }
        catch (Exception e) { emitter.completeWithError(e); }
        return emitter;
    }
}
