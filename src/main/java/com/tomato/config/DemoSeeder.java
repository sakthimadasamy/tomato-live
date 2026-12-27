package com.tomato.config;

import java.math.BigDecimal;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.data.geo.Point;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Component;

/** Idempotent demo data for the local web app. Uses fixed ids so eval sequences stay isolated. */
@Component
@ConditionalOnProperty(name = "app.demo-seed", havingValue = "true", matchIfMissing = true)
public class DemoSeeder implements ApplicationRunner {
    private static final Logger log = LoggerFactory.getLogger(DemoSeeder.class);
    private final JdbcTemplate db;
    private final StringRedisTemplate redis;
    private final double lat, lng;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();

    DemoSeeder(JdbcTemplate db, StringRedisTemplate redis,
            @Value("${app.demo-center-lat:12.9716}") double lat,
            @Value("${app.demo-center-lng:77.5946}") double lng) {
        this.db = db; this.redis = redis; this.lat = lat; this.lng = lng;
    }

    record DemoRestaurant(String id, String name, String email, String cuisine, String description,
        String address, double dLat, double dLng, String accent, double rating, int prep,
        List<DemoItem> items) {}
    record DemoItem(String id, String name, String description, String category, String price,
        String badge, String accent) {}

    @Override
    public void run(ApplicationArguments args) {
        String hash = encoder.encode("demo1234");
        user("demo_customer", "CUSTOMER", "Maya Chen", "maya@tomato.demo", hash, 0);
        user("demo_admin", "ADMIN", "Ops Lead", "admin@tomato.demo", hash, 0);
        user("demo_rider_1", "RIDER", "Arjun Kumar", "rider@tomato.demo", hash, 3);
        user("demo_rider_2", "RIDER", "Priya Nair", "priya@tomato.demo", hash, 2);

        var restaurants = List.of(
            new DemoRestaurant("demo_restaurant_1", "Red Tomato Kitchen", "kitchen@tomato.demo",
                "Italian • Wood-fired", "Hand-stretched sourdough pizza and slow-simmered tomato sauces.",
                "12, Church Street, Bengaluru", 0.0012, 0.0015, "#D93B2B", 4.8, 12,
                List.of(
                    new DemoItem("demo_item_1", "Margherita Pizza", "San Marzano tomato, buffalo mozzarella, basil",
                        "Pizza", "289.00", "Bestseller", "#D93B2B"),
                    new DemoItem("demo_item_2", "Arrabbiata Pasta", "Spicy tomato sauce, garlic, penne, parmesan",
                        "Pasta", "249.00", "Spicy", "#E8A33D"),
                    new DemoItem("demo_item_3", "Burrata & Tomato Salad", "Creamy burrata, heirloom tomatoes, olive oil",
                        "Starters", "219.00", "Fresh", "#2E6B4F"),
                    new DemoItem("demo_item_4", "Tiramisu", "Espresso-soaked sponge, mascarpone cream",
                        "Desserts", "179.00", null, "#8B5E3C"))),
            new DemoRestaurant("demo_restaurant_2", "Biryani & Co.", "biryani@tomato.demo",
                "South Indian • Biryani", "Long-grain basmati, saffron, slow-cooked dum biryani and sides.",
                "44, MG Road, Bengaluru", -0.0018, 0.0024, "#E8A33D", 4.7, 15,
                List.of(
                    new DemoItem("demo_item_5", "Hyderabadi Chicken Dum", "Saffron basmati, tender chicken, raita",
                        "Biryani", "329.00", "Bestseller", "#E8A33D"),
                    new DemoItem("demo_item_6", "Paneer Tikka Biryani", "Charred paneer, mint, fried onions",
                        "Biryani", "299.00", "Vegetarian", "#2E6B4F"),
                    new DemoItem("demo_item_7", "Gulab Jamun", "Two warm cardamom-syrup dumplings",
                        "Desserts", "119.00", null, "#D93B2B"))),
            new DemoRestaurant("demo_restaurant_3", "Green Bowl", "green@tomato.demo",
                "Healthy • Bowls", "Grain bowls, crisp salads and cold-pressed juices made fresh daily.",
                "8, Indiranagar 100ft Road, Bengaluru", 0.0021, -0.0014, "#2E6B4F", 4.6, 10,
                List.of(
                    new DemoItem("demo_item_8", "Harvest Grain Bowl", "Quinoa, roasted pumpkin, chickpeas, tahini",
                        "Bowls", "259.00", "Vegan", "#2E6B4F"),
                    new DemoItem("demo_item_9", "Smoky Tomato Soup", "Roasted tomato, basil oil, sourdough croutons",
                        "Starters", "149.00", "Fresh", "#D93B2B"),
                    new DemoItem("demo_item_10", "Mango Lassi", "Alphonso mango, thick curd, cardamom",
                        "Drinks", "129.00", null, "#E8A33D")))
        );

        for (var r : restaurants) {
            user(r.id(), "RESTAURANT", r.name(), r.email(), hash, 0);
            double rLat = lat + r.dLat(), rLng = lng + r.dLng();
            db.update("INSERT INTO restaurants(id, name, cuisine, description, address, lat, lng, accent, rating, prep_minutes) "
                    + "VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING",
                r.id(), r.name(), r.cuisine(), r.description(), r.address(), rLat, rLng, r.accent(), r.rating(), r.prep());
            for (var item : r.items()) {
                db.update("INSERT INTO menu_items(id, restaurant_id, name, description, category, price, badge, accent) "
                        + "VALUES (?,?,?,?,?,?,?,?) ON CONFLICT (id) DO NOTHING",
                    item.id(), r.id(), item.name(), item.description(), item.category(),
                    new BigDecimal(item.price()), item.badge(), item.accent());
            }
            try { redis.opsForGeo().add("geo:restaurants", new Point(rLng, rLat), r.id()); }
            catch (Exception e) { log.warn("Could not index demo restaurant {} in Redis: {}", r.id(), e.getMessage()); }
        }
        log.info("Demo seed ready: customer maya@tomato.demo; restaurants kitchen@tomato.demo, biryani@tomato.demo, green@tomato.demo; riders rider@tomato.demo, priya@tomato.demo; admin admin@tomato.demo (demo accounts enabled)");
    }

    private void user(String id, String role, String name, String email, String hash, int capacity) {
        db.update("INSERT INTO users(id, role, name, email, password_hash, capacity) VALUES (?,?,?,?,?,?) "
                + "ON CONFLICT (id) DO NOTHING", id, role, name, email, hash, capacity);
    }
}
