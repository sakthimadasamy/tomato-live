package com.tomato.config;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Map;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Small best-effort Redis-backed rate limit for public/sensitive endpoints.
 * It protects the API from accidental hammering without changing normal flows.
 * If Redis is briefly unavailable, requests are allowed (availability over hard-fail).
 */
@Component
public class RateLimitFilter extends OncePerRequestFilter {
    private final StringRedisTemplate redis;
    private final ObjectMapper json;
    private final boolean enabled;
    private final boolean trustProxy;
    private final int windowSeconds;
    private final int maxRequests;

    RateLimitFilter(StringRedisTemplate redis, ObjectMapper json,
            @Value("${app.rate-limit.enabled:true}") boolean enabled,
            @Value("${app.rate-limit.trust-proxy:false}") boolean trustProxy,
            @Value("${app.rate-limit.window-seconds:60}") int windowSeconds,
            @Value("${app.rate-limit.max-requests:120}") int maxRequests) {
        this.redis = redis;
        this.json = json;
        this.enabled = enabled;
        this.trustProxy = trustProxy;
        this.windowSeconds = Math.max(1, windowSeconds);
        this.maxRequests = Math.max(1, maxRequests);
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        if (!enabled || "OPTIONS".equalsIgnoreCase(request.getMethod())) return true;
        String p = request.getRequestURI();
        return !(p.equals("/api/auth/login") || p.equals("/api/auth/register")
            || p.equals("/api/payments/webhook") || p.equals("/api/support/ask")
            || p.equals("/api/support/chat") || p.equals("/api/eval/actors"));
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String ip = clientIp(request);
        String bucket = (Instant.now().getEpochSecond() / windowSeconds) + "";
        String key = "rl:" + request.getRequestURI() + ":" + ip + ":" + bucket;
        try {
            Long count = redis.opsForValue().increment(key);
            if (count != null && count == 1L) {
                redis.expire(key, java.time.Duration.ofSeconds(windowSeconds + 5));
            }
            if (count != null && count > maxRequests) {
                response.setStatus(429);
                response.setCharacterEncoding(StandardCharsets.UTF_8.name());
                response.setContentType("application/json");
                response.getWriter().write(json.writeValueAsString(Map.of(
                    "status", 429,
                    "error", "Too Many Requests",
                    "message", "Rate limit exceeded. Please retry shortly.",
                    "path", request.getRequestURI())));
                return;
            }
        } catch (Exception ignored) {
            // best-effort limiter: do not block requests if Redis is unavailable
        }
        chain.doFilter(request, response);
    }

    private String clientIp(HttpServletRequest request) {
        if (trustProxy) {
            String xff = request.getHeader("X-Forwarded-For");
            if (xff != null && !xff.isBlank()) {
                // Only trust the first hop forwarded by a configured reverse proxy.
                String ip = xff.split(",")[0].trim();
                if (!ip.isEmpty() && ip.length() <= 64) return ip;
            }
            String real = request.getHeader("X-Real-IP");
            if (real != null && !real.isBlank() && real.trim().length() <= 64) return real.trim();
        }
        return request.getRemoteAddr() == null ? "unknown" : request.getRemoteAddr();
    }
}
