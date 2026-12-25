package com.tomato.tracking;

import java.io.IOException;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/** Fan-out of server-sent events keyed by channel (order:<id>, rider:<id>, role:<ROLE>). */
@Service
public class EventHub {
    private static final Logger log = LoggerFactory.getLogger(EventHub.class);
    private static final long EMITTER_TIMEOUT_MS = 10 * 60 * 1000L;

    private final Map<String, Set<SseEmitter>> channels = new ConcurrentHashMap<>();

    public SseEmitter subscribe(String channel) {
        var emitter = new SseEmitter(EMITTER_TIMEOUT_MS);
        channels.computeIfAbsent(channel, k -> ConcurrentHashMap.newKeySet()).add(emitter);
        Runnable cleanup = () -> {
            var set = channels.get(channel);
            if (set != null) {
                set.remove(emitter);
                if (set.isEmpty()) channels.remove(channel, set);
            }
        };
        emitter.onCompletion(cleanup);
        emitter.onTimeout(cleanup);
        emitter.onError(e -> cleanup.run());
        return emitter;
    }

    public void send(String channel, String event, Object payload) {
        var emitters = channels.get(channel);
        if (emitters == null || emitters.isEmpty()) return;
        for (var emitter : List.copyOf(emitters)) {
            try {
                emitter.send(SseEmitter.event().name(event).data(payload));
            } catch (IOException | IllegalStateException e) {
                // The client is gone; just drop our reference. Calling completeWithError() from a
                // non-container thread can itself throw once the container has handled the error.
                emitters.remove(emitter);
            }
        }
    }

    public void broadcastRoles(String event, Object payload) {
        for (String role : List.of("ADMIN", "CUSTOMER", "RESTAURANT", "RIDER")) {
            send("role:" + role, event, payload);
        }
    }

    public int subscribers() {
        return channels.values().stream().mapToInt(Set::size).sum();
    }

    @Scheduled(fixedDelay = 15000)
    public void heartbeat() {
        channels.forEach((channel, emitters) -> {
            for (var emitter : List.copyOf(emitters)) {
                try { emitter.send(SseEmitter.event().comment("heartbeat")); }
                catch (IOException | IllegalStateException e) {
                    emitters.remove(emitter);
                }
            }
        });
    }
}
