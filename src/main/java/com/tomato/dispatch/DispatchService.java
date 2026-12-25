package com.tomato.dispatch;

import com.tomato.tracking.EventHub;
import jakarta.annotation.PostConstruct;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.geo.*;
import org.springframework.data.redis.connection.RedisGeoCommands.GeoRadiusCommandArgs;
import org.springframework.data.redis.connection.stream.*;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

@Service
public class DispatchService {
    private static final Logger log = LoggerFactory.getLogger(DispatchService.class);
    private static final String STREAM = "dispatch";
    private static final String GROUP = "workers";

    private final JdbcTemplate db;
    private final StringRedisTemplate redis;
    private final TransactionTemplate tx;
    private final EventHub hub;
    private final String worker = UUID.randomUUID().toString();
    /** Fallback interval for reading events produced by other app instances (ms). */
    private final long streamPollMs;
    /** Set locally after XADD so this instance consumes its own events without extra idle polls. */
    private final AtomicBoolean wake = new AtomicBoolean(false);
    private volatile long lastStreamPoll = 0;

    DispatchService(JdbcTemplate db, StringRedisTemplate redis, TransactionTemplate tx, EventHub hub,
            @Value("${app.dispatch.stream-poll-ms:5000}") long streamPollMs) {
        this.db = db; this.redis = redis; this.tx = tx; this.hub = hub;
        this.streamPollMs = Math.max(100, streamPollMs);
    }

    @PostConstruct
    void createGroup() {
        ensureGroup();
    }

    private void ensureGroup() {
        try {
            // MKSTREAM creates the stream if needed; if the group already exists Redis reports BUSYGROUP.
            redis.opsForStream().createGroup(STREAM, ReadOffset.from("0"), GROUP);
        } catch (Exception e) {
            log.info("Stream group already exists or could not be created yet: {}", e.getMessage());
        }
    }

    public void publish(String orderId) {
        try {
            redis.opsForStream().add(STREAM, Map.of("order", orderId));
            wake.set(true);
        } catch (Exception e) {
            log.warn("Publish failed; the sweep will retry {}", orderId, e);
        }
    }

    /**
     * Consumer-group reader. Runs often but only talks to Redis when a local publish woke it,
     * or every stream-poll-ms for events published by other instances. The DB sweep below is the
     * durable recovery path if an event is lost or Redis is briefly unavailable.
     */
    @Scheduled(fixedDelayString = "${app.dispatch.tick-ms:200}")
    void consume() {
        long now = System.currentTimeMillis();
        boolean woken = wake.getAndSet(false);
        if (!woken && now - lastStreamPoll < streamPollMs) return;
        lastStreamPoll = now;
        try {
            var records = redis.opsForStream().read(Consumer.from(GROUP, worker),
                StreamReadOptions.empty().count(50), StreamOffset.create(STREAM, ReadOffset.lastConsumed()));
            if (records == null) return;
            for (var r : records) {
                try {
                    Object orderId = r.getValue().get("order");
                    if (orderId != null) dispatch(String.valueOf(orderId));
                } catch (Exception e) {
                    log.warn("Dispatch for stream record {} failed; sweep will retry", r.getId(), e);
                } finally {
                    try {
                        redis.opsForStream().acknowledge(STREAM, GROUP, r.getId());
                    } catch (Exception e) {
                        log.warn("Could not ack stream record {}: {}", r.getId(), e.getMessage());
                    }
                }
            }
        } catch (Exception e) {
            if (String.valueOf(e.getMessage()).contains("NOGROUP")) {
                ensureGroup();
                wake.set(true);
            } else log.debug("Dispatch stream read failed: {}", e.getMessage());
        }
    }

    // Recovery path: expires old offers and retries unassigned orders, even if a stream event is lost.
    @Scheduled(fixedDelayString = "${app.dispatch.sweep-ms:1000}")
    void sweep() {
        db.update("UPDATE rider_offers SET status='EXPIRED' WHERE status='PENDING' AND expires_at <= now()");
        db.queryForList("SELECT id FROM orders o WHERE status='READY' AND rider_id IS NULL AND NOT EXISTS "
            + "(SELECT 1 FROM rider_offers f WHERE f.order_id=o.id AND f.status='PENDING') "
            + "ORDER BY created_at LIMIT 500", String.class).forEach(this::dispatch);
    }

    void dispatch(String orderId) {
        tx.executeWithoutResult(t -> {
            var order = db.queryForList("SELECT restaurant_id FROM orders WHERE id=? AND status='READY' "
                + "AND rider_id IS NULL FOR UPDATE SKIP LOCKED", orderId);
            if (order.isEmpty() || count("SELECT count(*) FROM rider_offers WHERE order_id=? "
                    + "AND status='PENDING'", orderId) > 0) return;
            var at = redis.opsForGeo().position("geo:restaurants", (String) order.get(0).get("restaurant_id"));
            if (at == null || at.isEmpty() || at.get(0) == null) return;
            var near = redis.opsForGeo().radius("geo:riders",
                new Circle(at.get(0), new Distance(10, Metrics.KILOMETERS)),
                GeoRadiusCommandArgs.newGeoRadiusArgs().sortAscending());
            if (near == null) return;
            for (var hit : near) {
                String rider = hit.getContent().getName();
                if (!Boolean.TRUE.equals(redis.hasKey("seen:" + rider))) continue;
                // Avoid duplicate live offers, but allow retrying an expired/declined offer on the next sweep.
                if (count("SELECT count(*) FROM rider_offers WHERE order_id=? AND rider_id=? "
                        + "AND status IN ('PENDING','ACCEPTED')", orderId, rider) > 0) continue;
                if (db.queryForList("SELECT id FROM users WHERE id=? FOR UPDATE SKIP LOCKED", rider)
                        .isEmpty()) continue;
                // pending offers count against capacity
                if (count("SELECT count(*) FROM users u WHERE u.id=? AND u.active + (SELECT count(*) "
                        + "FROM rider_offers WHERE rider_id=u.id AND status='PENDING') < u.capacity",
                        rider) == 0) continue;
                db.update("INSERT INTO rider_offers(id, order_id, rider_id, status, expires_at) VALUES "
                    + "('offer_' || nextval('seq_offer'), ?, ?, 'PENDING', now() + interval '30 seconds')",
                    orderId, rider);
                final String notifiedRider = rider;
                TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                    @Override public void afterCommit() {
                        hub.send("rider:" + notifiedRider, "offers_changed",
                            Map.of("order_id", orderId, "at", java.time.Instant.now().toString()));
                    }
                });
                return;
            }
        });
    }

    private int count(String sql, Object... args) { return db.queryForObject(sql, Integer.class, args); }
}
