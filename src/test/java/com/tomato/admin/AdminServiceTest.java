package com.tomato.admin;

import static org.junit.jupiter.api.Assertions.*;

import com.tomato.tracking.FakeTrackingService;
import java.math.BigDecimal;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

class AdminServiceTest {
    /** Minimal read-only JdbcTemplate double returning canned rows per SQL shape. */
    private static final class FakeDb extends JdbcTemplate {
        final List<String> queries = new ArrayList<>();

        @Override public List<Map<String, Object>> queryForList(String sql) {
            return queryForList(sql, new Object[0]);
        }

        @Override public <T> List<T> queryForList(String sql, Class<T> elementType) {
            queries.add(sql);
            if (elementType == String.class && sql.contains("SELECT id FROM orders")) {
                return List.of(elementType.cast("order_1"));
            }
            return List.of();
        }

        @Override public List<Map<String, Object>> queryForList(String sql, Object... args) {
            queries.add(sql);
            if (sql.contains("GROUP BY status") && sql.contains("FROM orders")) {
                return List.of(Map.of("status", "PLACED", "count", 1L),
                    Map.of("status", "READY", "count", 2L),
                    Map.of("status", "PICKED_UP", "count", 3L),
                    Map.of("status", "DELIVERED", "count", 4L));
            }
            if (sql.contains("GROUP BY role") && sql.contains("FROM users")) {
                return List.of(Map.of("role", "CUSTOMER", "count", 5L),
                    Map.of("role", "RIDER", "count", 2L));
            }
            if (sql.contains("FROM users WHERE role='RIDER'") && sql.contains("capacity")) {
                return List.of(Map.of("total", 2L, "active", 1L, "capacity", 5L));
            }
            if (sql.contains("SELECT id FROM users WHERE role='RIDER'")) {
                return List.of(Map.of("id", "rider_1"), Map.of("id", "rider_2"));
            }
            if (sql.contains("GROUP BY status") && sql.contains("FROM support_tickets")) {
                return List.of(Map.of("status", "OPEN", "count", 3L));
            }
            if (sql.contains("FROM users u LEFT JOIN restaurants")) {
                return List.of(Map.of("id", "rider_1", "role", "RIDER", "name", "Arjun",
                    "email", "rider@tomato.demo", "capacity", 3, "active", 1,
                    "deliveries", 7L, "earnings", new BigDecimal("840.00")));
            }
            if (sql.contains("SELECT id FROM orders WHERE status IN ('READY','PICKED_UP')")) {
                return List.of(Map.of("id", "order_1"));
            }
            return List.of();
        }

        @Override public <T> T queryForObject(String sql, Class<T> requiredType) {
            return queryForObject(sql, requiredType, new Object[0]);
        }

        @Override public <T> T queryForObject(String sql, Class<T> requiredType, Object... args) {
            queries.add(sql);
            if (sql.contains("rider_id IS NULL")) return requiredType.cast(1L);
            return requiredType.cast(0L);
        }

        @Override public Map<String, Object> queryForMap(String sql) {
            queries.add(sql);
            return Map.of("paid_orders", 4L, "paid_volume", new BigDecimal("1200.50"), "pending_orders", 2L);
        }
    }

    private static final class OnlineRedis extends StringRedisTemplate {
        @Override public Boolean hasKey(String key) { return "seen:rider_1".equals(key); }
    }

    private static AdminService service(FakeDb db) {
        var snapshot = new LinkedHashMap<String, Object>();
        snapshot.put("id", "order_1");
        snapshot.put("status", "PICKED_UP");
        snapshot.put("customer_id", "customer_1");
        snapshot.put("customer_name", "Maya");
        snapshot.put("restaurant_id", "demo_restaurant_1");
        snapshot.put("restaurant_name", "Red Tomato Kitchen");
        snapshot.put("rider_id", "rider_1");
        snapshot.put("rider_name", "Arjun");
        snapshot.put("eta_minutes", 9);
        snapshot.put("delayed", true);
        snapshot.put("delay_reason_label", "Traffic");
        snapshot.put("total", new BigDecimal("350.00"));
        snapshot.put("password_hash", "MUST_NOT_BE_EXPOSED");
        return new AdminService(db, new OnlineRedis(), new FakeTrackingService(snapshot));
    }

    @Test void overviewAggregatesOrdersPaymentsUsersAndTickets() {
        var out = service(new FakeDb()).overview();
        @SuppressWarnings("unchecked") var orders = (Map<String, Object>) out.get("orders");
        assertEquals(10L, orders.get("total"));
        @SuppressWarnings("unchecked") var byStatus = (Map<String, Object>) orders.get("by_status");
        assertEquals(2L, byStatus.get("READY"));
        @SuppressWarnings("unchecked") var deliveries = (Map<String, Object>) out.get("deliveries");
        assertEquals(5L, deliveries.get("active"));
        assertEquals(1L, deliveries.get("unassigned"));
        assertEquals(4L, deliveries.get("delivered"));
        @SuppressWarnings("unchecked") var payments = (Map<String, Object>) out.get("payments");
        assertEquals(new BigDecimal("1200.50"), payments.get("paid_volume"));
        @SuppressWarnings("unchecked") var users = (Map<String, Object>) out.get("users");
        assertEquals(1L, users.get("riders_online"));
        assertEquals(1L, users.get("riders_active"));
        @SuppressWarnings("unchecked") var tickets = (Map<String, Object>) out.get("tickets");
        assertEquals(3L, tickets.get("open"));
    }

    @Test void usersRejectsUnknownRoleAndNeverSelectsPasswordHash() {
        var db = new FakeDb();
        var svc = service(db);
        var ex = assertThrows(ResponseStatusException.class, () -> svc.users("SUPERUSER", null));
        assertEquals(HttpStatus.BAD_REQUEST, ex.getStatusCode());
        assertTrue(db.queries.isEmpty());
        svc.users("RIDER", "arjun");
        assertEquals(1, db.queries.size());
        assertFalse(db.queries.get(0).contains("password_hash"));
        assertTrue(db.queries.get(0).contains("u.role=?"));
    }

    @Test void usersIncludeRiderAvailabilityAndDeliveryStats() {
        var svc = service(new FakeDb());
        var out = svc.users("RIDER", "arjun");
        @SuppressWarnings("unchecked") var users = (List<Map<String, Object>>) out.get("users");
        assertEquals(1, users.size());
        var rider = users.get(0);
        assertEquals("rider_1", rider.get("id"));
        assertEquals(true, rider.get("online"));
        assertEquals(7L, rider.get("deliveries"));
        assertEquals(new BigDecimal("840.00"), rider.get("earnings"));
        assertFalse(rider.containsKey("password_hash"));
    }

    @Test void deliveriesProjectLiveTrackingFieldsWithoutSensitiveColumns() {
        var rows = service(new FakeDb()).deliveries();
        assertEquals(1, rows.size());
        var d = rows.get(0);
        assertEquals("order_1", d.get("id"));
        assertEquals("PICKED_UP", d.get("status"));
        assertEquals(9, d.get("eta_minutes"));
        assertEquals("Traffic", d.get("delay_reason_label"));
        assertFalse(d.containsKey("password_hash"));
    }
}
