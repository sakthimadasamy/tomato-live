package com.tomato.tracking;

import static com.tomato.common.Api.*;

import java.util.Map;
import org.springframework.http.MediaType;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

@RestController
public class TrackingController {
    private final TrackingService tracking;
    private final EventHub hub;

    TrackingController(TrackingService tracking, EventHub hub) {
        this.tracking = tracking; this.hub = hub;
    }

    /** Evaluation contract endpoint is /track; /tracking is kept for the existing dashboards. */
    @GetMapping({"/api/orders/{id}/tracking", "/api/orders/{id}/track"})
    public Map<String, Object> tracking(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        var snap = tracking.snapshot(id);
        if (snap == null) throw error(org.springframework.http.HttpStatus.NOT_FOUND, "Order not found");
        require(canView(jwt, snap));
        return snap;
    }

    @GetMapping(value = "/api/orders/{id}/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter streamOrder(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        var snap = tracking.snapshot(id);
        if (snap == null) throw error(org.springframework.http.HttpStatus.NOT_FOUND, "Order not found");
        require(canView(jwt, snap));
        var emitter = hub.subscribe("order:" + id);
        try {
            emitter.send(SseEmitter.event().name("snapshot").data(snap));
        } catch (Exception e) {
            emitter.completeWithError(e);
        }
        return emitter;
    }

    /** Role-scoped live feed for restaurant, rider, customer and admin dashboards. */
    @GetMapping(value = "/api/events/stream", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    public SseEmitter streamRole(@AuthenticationPrincipal Jwt jwt) {
        var emitter = hub.subscribe("role:" + role(jwt));
        try {
            emitter.send(SseEmitter.event().name("ready").data(Map.of("role", role(jwt))));
        } catch (Exception e) {
            emitter.completeWithError(e);
        }
        return emitter;
    }
}
