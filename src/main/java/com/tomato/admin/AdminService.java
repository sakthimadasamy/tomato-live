package com.tomato.admin;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.*;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/** Read-only operational views for the ADMIN role. Never selects password hashes or tokens. */
@Service
public class AdminService {
    private static final List<String> ROLES = List.of("CUSTOMER", "RESTAURANT", "RIDER", "ADMIN");

    private final JdbcTemplate db;
    private final StringRedisTemplate redis;
    private final com.tomato.tracking.TrackingService tracking;

    AdminService(JdbcTemplate db, StringRedisTemplate redis, com.tomato.tracking.TrackingService tracking) {
        this.db = db; this.redis = redis; this.tracking = tracking;
    }

    /** Aggregate counts used by the operations KPI row and delivery statistics. */
    public Map<String, Object> overview() {
        var statusRows = db.queryForList("SELECT status, count(*) AS count FROM orders GROUP BY status");
        var statusCounts = new LinkedHashMap<String, Long>();
        for (String s : List.of("PLACED", "ACCEPTED", "READY", "PICKED_UP", "DELIVERED", "CANCELLED"))
            statusCounts.put(s, 0L);
        for (var row : statusRows)
            statusCounts.put(String.valueOf(row.get("status")), ((Number) row.get("count")).longValue());
        long totalOrders = statusCounts.values().stream().mapToLong(Long::longValue).sum();
        long activeDeliveries = statusCounts.get("READY") + statusCounts.get("PICKED_UP");
        long unassigned = num(db.queryForObject(
            "SELECT count(*) FROM orders WHERE status='READY' AND rider_id IS NULL", Long.class));

        var payment = db.queryForMap("""
            SELECT count(*) FILTER (WHERE payment_status='PAID') AS paid_orders,
                   coalesce(sum(total) FILTER (WHERE payment_status='PAID'), 0) AS paid_volume,
                   count(*) FILTER (WHERE payment_status='PENDING') AS pending_orders
            FROM orders
            """);

        var userRows = db.queryForList("SELECT role, count(*) AS count FROM users GROUP BY role");
        var userCounts = new LinkedHashMap<String, Long>();
        for (String r : ROLES) userCounts.put(r, 0L);
        for (var row : userRows)
            userCounts.merge(String.valueOf(row.get("role")), ((Number) row.get("count")).longValue(), Long::sum);

        var riderRows = db.queryForList("""
            SELECT count(*) AS total, coalesce(sum(active), 0) AS active,
                   coalesce(sum(capacity), 0) AS capacity
            FROM users WHERE role='RIDER'
            """);
        var riderLoad = riderRows.get(0);
        long onlineRiders = 0;
        if (riderLoad.get("total") != null && ((Number) riderLoad.get("total")).longValue() > 0) {
            for (var row : db.queryForList("SELECT id FROM users WHERE role='RIDER'")) {
                if (online(String.valueOf(row.get("id")))) onlineRiders++;
            }
        }

        var ticketRows = db.queryForList("SELECT status, count(*) AS count FROM support_tickets GROUP BY status");
        var ticketCounts = new LinkedHashMap<String, Long>();
        for (String s : List.of("OPEN", "ANSWERED", "RESOLVED", "CLOSED")) ticketCounts.put(s, 0L);
        for (var row : ticketRows)
            ticketCounts.merge(String.valueOf(row.get("status")), ((Number) row.get("count")).longValue(), Long::sum);

        var out = new LinkedHashMap<String, Object>();
        out.put("orders", Map.of("total", totalOrders, "by_status", statusCounts));
        out.put("deliveries", Map.of("active", activeDeliveries, "unassigned", unassigned,
            "delivered", statusCounts.get("DELIVERED"), "cancelled", statusCounts.get("CANCELLED")));
        out.put("payments", Map.of("paid_orders", num(payment.get("paid_orders")),
            "paid_volume", payment.get("paid_volume") == null ? BigDecimal.ZERO : payment.get("paid_volume"),
            "pending_orders", num(payment.get("pending_orders"))));
        out.put("users", Map.of("by_role", userCounts, "riders_online", onlineRiders,
            "riders_active", num(riderLoad.get("active")), "rider_capacity", num(riderLoad.get("capacity"))));
        out.put("tickets", Map.of("by_status", ticketCounts,
            "open", ticketCounts.get("OPEN") + ticketCounts.get("ANSWERED")));
        out.put("generated_at", Instant.now().toString());
        return out;
    }

    /** User directory across all roles; rider rows include live Redis heartbeat and delivery stats. */
    public Map<String, Object> users(String role, String q) {
        String normalizedRole = null;
        if (role != null && !role.isBlank()) {
            normalizedRole = role.toUpperCase(Locale.ROOT);
            if (!ROLES.contains(normalizedRole))
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Invalid role");
        }
        String needle = q == null || q.isBlank() ? null : q.trim().toLowerCase(Locale.ROOT);
        var sql = new StringBuilder("""
            SELECT u.id, u.role, u.name, u.email, u.capacity, u.active, u.created_at::text,
                   r.name AS restaurant_name, r.cuisine AS restaurant_cuisine, r.rating AS restaurant_rating,
                   (SELECT count(*) FROM orders o WHERE o.rider_id=u.id AND o.status='DELIVERED') AS deliveries,
                   (SELECT coalesce(sum(o.total),0) FROM orders o WHERE o.rider_id=u.id AND o.status='DELIVERED') AS earnings
            FROM users u LEFT JOIN restaurants r ON r.id=u.id
            WHERE 1=1
            """);
        var args = new ArrayList<Object>();
        if (normalizedRole != null) { sql.append(" AND u.role=?"); args.add(normalizedRole); }
        if (needle != null) {
            String like = "%" + needle + "%";
            sql.append(" AND (lower(coalesce(u.name,'')) LIKE ? OR lower(coalesce(u.email,'')) LIKE ? "
                + "OR lower(u.id) LIKE ? OR lower(coalesce(r.name,'')) LIKE ?)");
            args.addAll(List.of(like, like, like, like));
        }
        sql.append(" ORDER BY u.role, u.created_at DESC LIMIT 200");

        var users = new ArrayList<Map<String, Object>>();
        for (var row : db.queryForList(sql.toString(), args.toArray())) {
            var m = new LinkedHashMap<String, Object>(row);
            if ("RIDER".equals(row.get("role"))) m.put("online", online(String.valueOf(row.get("id"))));
            users.add(m);
        }
        return Map.of("users", users);
    }

    /** Active deliveries (READY / PICKED_UP) with the same live ETA and delay diagnosis as tracking. */
    public List<Map<String, Object>> deliveries() {
        var ids = db.queryForList("""
            SELECT id FROM orders WHERE status IN ('READY','PICKED_UP')
            ORDER BY CASE WHEN status='PICKED_UP' THEN 0 ELSE 1 END, updated_at DESC LIMIT 100
            """, String.class);
        var out = new ArrayList<Map<String, Object>>();
        for (String id : ids) {
            var snap = tracking.snapshot(id);
            if (snap == null) continue;
            var m = new LinkedHashMap<String, Object>();
            for (String key : List.of("id", "status", "payment_status", "customer_id", "customer_name",
                "restaurant_id", "restaurant_name", "rider_id", "rider_name", "total", "eta_minutes",
                "remaining_km", "delayed", "delay_reason", "delay_reason_label", "rider_lat", "rider_lng",
                "delivery_address", "created_at", "updated_at")) {
                if (snap.containsKey(key)) m.put(key, snap.get(key));
            }
            out.add(m);
        }
        return out;
    }

    private boolean online(String riderId) {
        try { return Boolean.TRUE.equals(redis.hasKey("seen:" + riderId)); }
        catch (Exception ignored) { return false; }
    }

    private static long num(Object n) { return n instanceof Number v ? v.longValue() : 0L; }
}
