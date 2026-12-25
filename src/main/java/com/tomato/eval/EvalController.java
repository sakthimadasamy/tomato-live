package com.tomato.eval;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.time.*;
import java.util.*;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.geo.Point;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.web.bind.annotation.*;

@RestController
@ConditionalOnProperty(name = "app.eval-enabled", havingValue = "true")
public class EvalController {
    record Near(@DecimalMin("-85") @DecimalMax("85") double lat,
        @DecimalMin("-180") @DecimalMax("180") double lng) {}
    record Request(@Min(0) @Max(1000) int riders, @Min(0) @Max(100) int restaurants,
        @Min(0) @Max(1000) int customers, @NotNull @Valid Near near, @Min(1) @Max(10) int riderCapacity) {}

    private final JdbcTemplate db;
    private final StringRedisTemplate redis;
    private final JwtEncoder encoder;

    EvalController(JdbcTemplate db, StringRedisTemplate redis, JwtEncoder encoder) {
        this.db = db; this.redis = redis; this.encoder = encoder;
    }

    @PostMapping("/api/eval/actors")
    Map<String, Object> actors(@Valid @RequestBody Request q) {
        return Map.of("riders", create("RIDER", q.riders, q),
            "restaurants", create("RESTAURANT", q.restaurants, q),
            "customers", create("CUSTOMER", q.customers, q));
    }

    private List<Map<String, Object>> create(String role, int count, Request q) {
        var out = new ArrayList<Map<String, Object>>();
        String name = role.toLowerCase();
        for (int i = 0; i < count; i++) {
            String id = name + "_" + db.queryForObject("SELECT nextval('seq_" + name + "')", Long.class);
            int capacity = role.equals("RIDER") ? q.riderCapacity : 0;
            db.update("INSERT INTO users(id, role, capacity) VALUES (?,?,?)", id, role, capacity);
            var point = new Point(q.near.lng + (i % 10) * 0.001, q.near.lat + (i / 10) * 0.0001);
            if (role.equals("RESTAURANT")) redis.opsForGeo().add("geo:restaurants", point, id);
            if (role.equals("RIDER")) {
                redis.opsForGeo().add("geo:riders", point, id);
                redis.opsForValue().set("seen:" + id, Instant.now().toString(), Duration.ofSeconds(60));
            }
            var claims = JwtClaimsSet.builder().subject(id).claim("role", role)
                .expiresAt(Instant.now().plus(Duration.ofHours(12))).build();
            String token = encoder.encode(JwtEncoderParameters.from(
                JwsHeader.with(MacAlgorithm.HS256).build(), claims)).getTokenValue();
            var actor = new LinkedHashMap<String, Object>(Map.of("id", id, "token", token));
            if (capacity > 0) actor.put("capacity", capacity);
            out.add(actor);
        }
        return out;
    }
}
