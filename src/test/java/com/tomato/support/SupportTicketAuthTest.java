package com.tomato.support;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.tomato.tracking.FakeTrackingService;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.server.ResponseStatusException;

class SupportTicketAuthTest {
    private static final class FakeDb extends JdbcTemplate {
        final List<String> updates = new ArrayList<>();

        @Override public <T> T queryForObject(String sql, Class<T> requiredType) {
            if (sql.contains("seq_ticket")) return requiredType.cast(1L);
            throw new UnsupportedOperationException(sql);
        }

        @Override public <T> T queryForObject(String sql, Class<T> requiredType, Object... args) {
            return queryForObject(sql, requiredType);
        }

        @Override public int update(String sql) {
            updates.add(sql);
            return 1;
        }

        @Override public int update(String sql, Object... args) {
            return update(sql);
        }
    }

    @Test void creatingTicketRequiresOwnershipOfReferencedOrder() {
        var db = new FakeDb();
        var support = new SupportService(db, new FakeTrackingService("order_1", "customer_1"),
            new ObjectMapper(),
            "", "https://api.openai.com/v1", "test");

        var outsider = Jwt.withTokenValue("t").header("alg", "HS256")
            .subject("customer_2").claim("role", "CUSTOMER").build();
        var ex = assertThrows(ResponseStatusException.class,
            () -> support.createTicket(outsider, "Help", "general", "order_1", "question"));
        assertEquals(HttpStatus.FORBIDDEN, ex.getStatusCode());
        assertTrue(db.updates.isEmpty());

        var owner = Jwt.withTokenValue("t").header("alg", "HS256")
            .subject("customer_1").claim("role", "CUSTOMER").build();
        assertEquals("ticket_1", support.createTicket(owner, "Help", "general", "order_1", "question"));
        assertEquals(2, db.updates.size());
    }
}
