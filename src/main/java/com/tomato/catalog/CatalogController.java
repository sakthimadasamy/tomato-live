package com.tomato.catalog;

import static com.tomato.common.Api.*;

import com.tomato.tracking.EtaCalculator;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/catalog")
public class CatalogController {
    public record MenuItemRequest(@NotBlank String name, String description, String category,
        @NotNull @Positive @Digits(integer = 8, fraction = 2) BigDecimal price,
        String badge, Boolean available, String restaurantId) {}
    public record Availability(@NotNull Boolean available) {}

    private final JdbcTemplate db;

    CatalogController(JdbcTemplate db) { this.db = db; }

    @GetMapping("/restaurants")
    public Map<String, Object> restaurants(@RequestParam(required = false) Double lat,
            @RequestParam(required = false) Double lng, @RequestParam(required = false) String q) {
        var rows = db.queryForList("""
            SELECT id, name, cuisine, description, address, lat, lng, accent, rating, prep_minutes
            FROM restaurants WHERE active=true ORDER BY rating DESC, name
            """);
        var out = new ArrayList<Map<String, Object>>();
        for (var r : rows) {
            var m = new LinkedHashMap<String, Object>(r);
            m.put("menu", menu((String) r.get("id"), null));
            if (lat != null && lng != null && r.get("lat") != null && r.get("lng") != null) {
                double km = EtaCalculator.haversineKm(lat, lng,
                    ((Number) r.get("lat")).doubleValue(), ((Number) r.get("lng")).doubleValue());
                m.put("distance_km", Math.round(km * 10) / 10.0);
                m.put("estimated_minutes", EtaCalculator.estimateMinutes("PLACED", km, 0, 0,
                    ((Number) r.get("prep_minutes")).intValue()));
            }
            if (q != null && !q.isBlank()) {
                String needle = q.toLowerCase(Locale.ROOT);
                String hay = (r.get("name") + " " + r.get("cuisine") + " " + r.get("description") + " "
                    + ((List<?>) m.get("menu")).stream().map(item -> String.valueOf(((Map<?, ?>) item).get("name")))
                        .reduce("", (a, b) -> a + " " + b)).toLowerCase(Locale.ROOT);
                if (!hay.contains(needle)) continue;
            }
            out.add(m);
        }
        return Map.of("restaurants", out);
    }

    @GetMapping("/restaurants/{id}")
    public Map<String, Object> restaurant(@PathVariable String id) {
        var rows = db.queryForList("""
            SELECT id, name, cuisine, description, address, lat, lng, accent, rating, prep_minutes
            FROM restaurants WHERE id=? AND active=true
            """, id);
        if (rows.isEmpty()) throw error(HttpStatus.NOT_FOUND, "Restaurant not found");
        var m = new LinkedHashMap<String, Object>(rows.get(0));
        m.put("menu", menu(id, null));
        return m;
    }

    @GetMapping("/menu")
    public Map<String, Object> myMenu(@AuthenticationPrincipal Jwt jwt) {
        require(List.of("RESTAURANT", "ADMIN").contains(role(jwt)));
        return Map.of("menu", menu(role(jwt).equals("ADMIN") ? null : jwt.getSubject(), null));
    }

    @PostMapping("/menu")
    public Map<String, Object> addItem(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody MenuItemRequest q) {
        require(List.of("RESTAURANT", "ADMIN").contains(role(jwt)));
        String restaurantId = role(jwt).equals("ADMIN") ? q.restaurantId() : jwt.getSubject();
        if (restaurantId == null || db.queryForList("SELECT id FROM restaurants WHERE id=?", restaurantId).isEmpty())
            throw error(role(jwt).equals("ADMIN") ? HttpStatus.BAD_REQUEST : HttpStatus.CONFLICT,
                "Restaurant not found");
        String id = "item_" + db.queryForObject("SELECT nextval('seq_menu_item')", Long.class);
        db.update("INSERT INTO menu_items(id, restaurant_id, name, description, category, price, badge, available) "
                + "VALUES (?,?,?,?,?,?,?,?)",
            id, restaurantId, q.name().trim(), q.description() == null ? "" : q.description().trim(),
            q.category() == null || q.category().isBlank() ? "Mains" : q.category().trim(),
            q.price(), q.badge(), q.available() == null || q.available());
        return db.queryForMap("SELECT * FROM menu_items WHERE id=?", id);
    }

    @PatchMapping("/menu/{itemId}")
    public Map<String, Object> setAvailable(@AuthenticationPrincipal Jwt jwt,
            @PathVariable String itemId, @Valid @RequestBody Availability q) {
        require(List.of("RESTAURANT", "ADMIN").contains(role(jwt)));
        String sql = role(jwt).equals("ADMIN")
            ? "UPDATE menu_items SET available=? WHERE id=?"
            : "UPDATE menu_items SET available=? WHERE id=? AND restaurant_id=?";
        int updated = role(jwt).equals("ADMIN")
            ? db.update(sql, q.available(), itemId)
            : db.update(sql, q.available(), itemId, jwt.getSubject());
        if (updated == 0) throw error(HttpStatus.NOT_FOUND, "Menu item not found");
        return db.queryForMap("SELECT * FROM menu_items WHERE id=?", itemId);
    }

    private List<Map<String, Object>> menu(String restaurantId, Boolean onlyAvailable) {
        if (restaurantId == null) {
            return db.queryForList("SELECT id, restaurant_id, name, description, category, price, badge, available, accent "
                + "FROM menu_items ORDER BY restaurant_id, sort_order, name");
        }
        return db.queryForList("SELECT id, restaurant_id, name, description, category, price, badge, available, accent "
            + "FROM menu_items WHERE restaurant_id=? " + (Boolean.TRUE.equals(onlyAvailable) ? "AND available=true " : "")
            + "ORDER BY sort_order, name", restaurantId);
    }
}
