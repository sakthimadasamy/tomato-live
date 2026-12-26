package com.tomato.tracking;

import java.util.Map;

/** Test double in TrackingService's package so the package-private constructor is accessible. */
public class FakeTrackingService extends TrackingService {
    private final Map<String, Object> snapshot;

    public FakeTrackingService(String orderId, String customerId) {
        this(Map.of("id", orderId, "customer_id", customerId));
    }

    public FakeTrackingService(Map<String, Object> snapshot) {
        super(null, null, null, 12.9716, 77.5946);
        this.snapshot = snapshot;
    }

    @Override public Map<String, Object> snapshot(String orderId) {
        return snapshot.get("id").equals(orderId) ? snapshot : null;
    }
}
