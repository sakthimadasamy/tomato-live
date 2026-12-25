package com.tomato.payment;

import static com.tomato.common.Api.error;

import com.fasterxml.jackson.databind.*;
import com.tomato.tracking.TrackingService;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

@RestController
public class PaymentController {
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final TrackingService tracking;
    private final byte[] secret;

    PaymentController(JdbcTemplate db, ObjectMapper json, TrackingService tracking,
            @Value("${app.webhook-secret}") String secret) {
        this.db = db; this.json = json; this.tracking = tracking;
        this.secret = secret.getBytes(StandardCharsets.UTF_8);
    }

    @PostMapping("/api/payments/webhook")
    @Transactional
    public Map<String, Object> webhook(@RequestHeader(value = "X-Signature", required = false) String header,
            @RequestBody byte[] raw) throws Exception {
        verify(header, raw);
        JsonNode e;
        try { e = json.readTree(raw); }
        catch (java.io.IOException x) { throw error(HttpStatus.BAD_REQUEST, "Malformed payload"); }
        String id = e.path("id").asText(), type = e.path("type").asText();
        if (id.isBlank() || type.isBlank()) throw error(HttpStatus.BAD_REQUEST, "Malformed payload");
        if (db.update("INSERT INTO webhook_events(id) VALUES (?) ON CONFLICT DO NOTHING", id) == 0)
            return Map.of("status", "duplicate");
        if (!type.equals("payment.succeeded")) return Map.of("status", "ignored");
        String orderId = e.path("data").path("order_id").asText();
        JsonNode amount = e.path("data").path("amount");
        var rows = db.queryForList("SELECT total FROM orders WHERE id=? FOR UPDATE", orderId);
        // throwing rolls back the event insert, so a corrected retry can succeed
        if (rows.isEmpty()) throw error(HttpStatus.NOT_FOUND, "Order not found");
        if (!amount.isNumber() || amount.decimalValue()
                .compareTo((java.math.BigDecimal) rows.get(0).get("total")) != 0)
            throw error(HttpStatus.UNPROCESSABLE_ENTITY, "Amount mismatch");
        db.update("UPDATE orders SET payment_status='PAID', updated_at=now() WHERE id=?", orderId);
        org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
            new org.springframework.transaction.support.TransactionSynchronization() {
                @Override public void afterCommit() { tracking.publishOrder(orderId); }
            });
        return Map.of("status", "processed");
    }

    private void verify(String header, byte[] raw) throws Exception {
        WebhookSigner.verify(header, raw, secret, Instant.now().getEpochSecond());
    }
}
