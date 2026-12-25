package com.tomato.config;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

@RestController
public class HealthController {
    private final JdbcTemplate db;
    private final StringRedisTemplate redis;

    HealthController(JdbcTemplate db, StringRedisTemplate redis) {
        this.db = db; this.redis = redis;
    }

    @GetMapping("/api/health")
    public Map<String, Object> health() {
        var out = new LinkedHashMap<String, Object>();
        try {
            db.queryForObject("SELECT 1", Integer.class);
            out.put("db", "UP");
        } catch (Exception e) {
            out.put("db", "DOWN");
        }
        try (var connection = redis.getConnectionFactory().getConnection()) {
            connection.ping();
            out.put("redis", "UP");
        } catch (Exception e) {
            out.put("redis", "DOWN");
        }
        boolean ok = "UP".equals(out.get("db")) && "UP".equals(out.get("redis"));
        out.put("status", ok ? "UP" : "DOWN");
        if (!ok) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Dependencies unavailable", null);
        return out;
    }
}
