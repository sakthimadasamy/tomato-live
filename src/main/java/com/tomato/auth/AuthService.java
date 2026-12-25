package com.tomato.auth;

import static com.tomato.common.Api.error;

import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.data.geo.Point;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;

@Service
public class AuthService {
    public record Register(String name, String email, String password, String role,
        String restaurantName, String cuisine, String description, String address,
        Double lat, Double lng, Integer capacity) {}
    public record Login(String email, String password) {}

    private final JdbcTemplate db;
    private final StringRedisTemplate redis;
    private final Tokens tokens;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();
    private final double centerLat, centerLng;

    AuthService(JdbcTemplate db, StringRedisTemplate redis, Tokens tokens,
            @Value("${app.demo-center-lat:12.9716}") double centerLat,
            @Value("${app.demo-center-lng:77.5946}") double centerLng) {
        this.db = db; this.redis = redis; this.tokens = tokens;
        this.centerLat = centerLat; this.centerLng = centerLng;
    }

    public Map<String, Object> register(Register q) {
        String role = q.role() == null ? "" : q.role().toUpperCase(Locale.ROOT);
        if (!List.of("CUSTOMER", "RESTAURANT", "RIDER").contains(role))
            throw error(HttpStatus.BAD_REQUEST, "Role must be CUSTOMER, RESTAURANT or RIDER");
        String email = q.email().trim().toLowerCase(Locale.ROOT);
        if (count("SELECT count(*) FROM users WHERE lower(email)=?", email) > 0)
            throw error(HttpStatus.CONFLICT, "Email already registered");

        String seq = role.equals("CUSTOMER") ? "customer" : role.equals("RESTAURANT") ? "restaurant" : "rider";
        String id = seq + "_" + db.queryForObject("SELECT nextval('seq_" + seq + "')", Long.class);
        int capacity = role.equals("RIDER") ? (q.capacity() == null ? 2 : q.capacity()) : 0;
        db.update("INSERT INTO users(id, role, name, email, password_hash, capacity) VALUES (?,?,?,?,?,?)",
            id, role, q.name().trim(), email, encoder.encode(q.password()), capacity);

        if (role.equals("RESTAURANT")) {
            double lat = q.lat() == null ? centerLat : q.lat();
            double lng = q.lng() == null ? centerLng : q.lng();
            db.update("INSERT INTO restaurants(id, name, cuisine, description, address, lat, lng) VALUES (?,?,?,?,?,?,?)",
                id, q.restaurantName() == null || q.restaurantName().isBlank() ? q.name().trim() : q.restaurantName().trim(),
                q.cuisine() == null || q.cuisine().isBlank() ? "Multi-cuisine" : q.cuisine().trim(),
                q.description() == null ? "" : q.description().trim(),
                q.address() == null ? "" : q.address().trim(), lat, lng);
            redis.opsForGeo().add("geo:restaurants", new Point(lng, lat), id);
        }
        return session(id, role, q.name().trim(), email, capacity);
    }

    public Map<String, Object> login(Login q) {
        var rows = db.queryForList("SELECT id, role, name, email, password_hash, capacity "
            + "FROM users WHERE lower(email)=?", q.email() == null ? "" : q.email().trim().toLowerCase(Locale.ROOT));
        if (rows.isEmpty()) throw error(HttpStatus.UNAUTHORIZED, "Invalid email or password");
        var u = rows.get(0);
        String hash = (String) u.get("password_hash");
        if (hash == null || !encoder.matches(q.password(), hash))
            throw error(HttpStatus.UNAUTHORIZED, "Invalid email or password");
        return session((String) u.get("id"), (String) u.get("role"),
            (String) u.get("name"), (String) u.get("email"), ((Number) u.get("capacity")).intValue());
    }

    public Map<String, Object> profile(String id, String roleFromJwt) {
        var rows = db.queryForList("SELECT id, role, name, email, capacity, active FROM users WHERE id=?", id);
        var u = rows.isEmpty()
            ? Map.<String, Object>of("id", id, "role", roleFromJwt, "name", id)
            : rows.get(0);
        var out = new LinkedHashMap<String, Object>(u);
        out.put("token_issued_for", roleFromJwt);
        if ("RESTAURANT".equals(u.get("role"))) {
            var r = db.queryForList("SELECT id, name, cuisine, description, address, lat, lng, accent, rating, prep_minutes "
                + "FROM restaurants WHERE id=?", id);
            if (!r.isEmpty()) out.put("restaurant", r.get(0));
        }
        return out;
    }

    private Map<String, Object> session(String id, String role, String name, String email, int capacity) {
        var out = new LinkedHashMap<String, Object>();
        out.put("id", id);
        out.put("role", role);
        out.put("name", name);
        out.put("email", email);
        out.put("capacity", capacity);
        out.put("token", tokens.issue(id, role, name));
        return out;
    }

    private int count(String sql, Object... args) {
        return db.queryForObject(sql, Integer.class, args);
    }
}
