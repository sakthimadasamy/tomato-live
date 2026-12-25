package com.tomato.config;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.lang.reflect.Proxy;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.ValueOperations;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class SecurityHardeningTest {
    /** Minimal in-memory ValueOperations double: only increment/expire are used by RateLimitFilter. */
    private static final class CountingRedis extends StringRedisTemplate {
        final Map<String, Long> counters = new HashMap<>();
        final List<String> expireKeys = new ArrayList<>();

        @Override public Boolean expire(String key, Duration timeout) {
            expireKeys.add(key);
            return true;
        }

        @SuppressWarnings("unchecked")
        @Override public ValueOperations<String, String> opsForValue() {
            return (ValueOperations<String, String>) Proxy.newProxyInstance(
                ValueOperations.class.getClassLoader(), new Class<?>[]{ValueOperations.class},
                (proxy, method, args) -> switch (method.getName()) {
                    case "increment" -> {
                        String key = String.valueOf(args[0]);
                        long delta = args.length > 1 ? ((Number) args[1]).longValue() : 1L;
                        yield counters.merge(key, delta, Long::sum);
                    }
                    case "expire" -> { expireKeys.add(String.valueOf(args[0])); yield true; }
                    case "toString" -> "CountingRedis";
                    case "hashCode" -> System.identityHashCode(proxy);
                    case "equals" -> proxy == args[0];
                    default -> throw new UnsupportedOperationException(method.getName());
                });
        }
    }

    @Test void rateLimitIgnoresSpoofedForwardedForByDefault() throws Exception {
        var redis = new CountingRedis();
        var filter = new RateLimitFilter(redis, new ObjectMapper(), true, false, 60, 2);

        var req = new MockHttpServletRequest("POST", "/api/auth/login");
        req.setRemoteAddr("10.0.0.1");
        req.addHeader("X-Forwarded-For", "203.0.113.9");
        filter.doFilter(req, new MockHttpServletResponse(), new MockFilterChain());

        assertEquals(1, redis.counters.size());
        assertTrue(redis.counters.keySet().iterator().next().contains("10.0.0.1"));
        assertFalse(redis.counters.keySet().iterator().next().contains("203.0.113.9"));
    }

    @Test void rateLimitReturns429WhenMaxExceeded() throws Exception {
        var redis = new CountingRedis();
        var filter = new RateLimitFilter(redis, new ObjectMapper(), true, false, 60, 2);

        var first = new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("POST", "/api/support/ask"), first, new MockFilterChain());
        assertEquals(200, first.getStatus());
        var second = new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("POST", "/api/support/ask"), second, new MockFilterChain());
        assertEquals(200, second.getStatus());
        var blocked = new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("POST", "/api/support/ask"), blocked, new MockFilterChain());
        assertEquals(429, blocked.getStatus());
        assertTrue(blocked.getContentAsString().contains("Rate limit exceeded"));
        assertEquals(1, redis.expireKeys.size());
    }

    @Test void skipsPreflightAndUnlistedPaths() throws Exception {
        var redis = new CountingRedis();
        var filter = new RateLimitFilter(redis, new ObjectMapper(), true, false, 60, 2);
        filter.doFilter(new MockHttpServletRequest("OPTIONS", "/api/auth/login"),
            new MockHttpServletResponse(), new MockFilterChain());
        filter.doFilter(new MockHttpServletRequest("GET", "/api/catalog/menu"),
            new MockHttpServletResponse(), new MockFilterChain());
        assertTrue(redis.counters.isEmpty());
    }
}
