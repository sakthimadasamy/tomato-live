package com.tomato.config;

import static com.tomato.common.Api.*;

import java.util.Map;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.bind.annotation.*;

/**
 * Local demo convenience: simulates the signed payment webhook so the UI can complete an order
 * without an external PSP. Disabled when DEMO_SEED_ENABLED=false; production payments only
 * arrive through POST /api/payments/webhook with a valid HMAC signature.
 */
@RestController
@ConditionalOnProperty(name = "app.demo-seed", havingValue = "true", matchIfMissing = true)
public class DemoPaymentController {
    private final JdbcTemplate db;
    private final TransactionTemplate tx;
    private final com.tomato.tracking.TrackingService tracking;

    DemoPaymentController(JdbcTemplate db, TransactionTemplate tx, com.tomato.tracking.TrackingService tracking) {
        this.db = db; this.tx = tx; this.tracking = tracking;
    }

    @PostMapping("/api/orders/{id}/pay")
    Map<String, Object> pay(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        var result = tx.execute(t -> {
            var rows = db.queryForList("SELECT customer_id, total, status, payment_status FROM orders WHERE id=? FOR UPDATE", id);
            if (rows.isEmpty()) throw error(HttpStatus.NOT_FOUND, "Order not found");
            var o = rows.get(0);
            require(role(jwt).equals("ADMIN") || jwt.getSubject().equals(o.get("customer_id")));
            if (!"PENDING".equals(o.get("payment_status")))
                throw error(HttpStatus.CONFLICT, "Payment already " + o.get("payment_status"));
            db.update("INSERT INTO webhook_events(id) VALUES (?) ON CONFLICT DO NOTHING", "demo_" + id);
            db.update("UPDATE orders SET payment_status='PAID', updated_at=now() WHERE id=?", id);
            return Map.of("status", "processed", "order_id", id, "amount", o.get("total"));
        });
        tracking.publishOrder(id);
        return result;
    }
}
