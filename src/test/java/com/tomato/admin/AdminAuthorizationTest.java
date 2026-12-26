package com.tomato.admin;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.nimbusds.jose.jwk.source.ImmutableSecret;
import com.tomato.config.SecurityConfig;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import javax.crypto.spec.SecretKeySpec;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;

@WebMvcTest(AdminController.class)
@Import({SecurityConfig.class, AdminAuthorizationTest.Stubs.class})
@TestPropertySource(properties = {
    "app.jwt-secret=test-admin-secret-at-least-32-characters-long",
    "app.cors.allowed-origins=http://localhost:5173"
})
class AdminAuthorizationTest {
    private static final String SECRET = "test-admin-secret-at-least-32-characters-long";

    /** Plain stubs avoid Mockito inline instrumentation (unsupported on newer JDKs). */
    static class Stubs {
        @Bean AdminService adminService() {
            return new AdminService(null, null, null) {
                @Override public Map<String, Object> overview() {
                    return Map.of("orders", Map.of("total", 3));
                }
                @Override public Map<String, Object> users(String role, String q) {
                    return Map.of("users", List.of(Map.of("id", "rider_1", "role", "RIDER")));
                }
                @Override public List<Map<String, Object>> deliveries() {
                    return List.of(Map.of("id", "order_1", "status", "PICKED_UP"));
                }
            };
        }
        @Bean StringRedisTemplate stringRedisTemplate() {
            return new StringRedisTemplate(new org.springframework.data.redis.connection.lettuce.LettuceConnectionFactory());
        }
    }

    @Autowired MockMvc mvc;

    private static String token(String role) {
        var key = new SecretKeySpec(SECRET.getBytes(StandardCharsets.UTF_8), "HmacSHA256");
        JwtEncoder encoder = new NimbusJwtEncoder(new ImmutableSecret<>(key));
        var claims = JwtClaimsSet.builder().subject("user_1").claim("role", role)
            .issuedAt(Instant.now()).expiresAt(Instant.now().plusSeconds(600)).build();
        return encoder.encode(JwtEncoderParameters.from(
            JwsHeader.with(MacAlgorithm.HS256).build(), claims)).getTokenValue();
    }

    @Test void adminEndpointsRequireAuthentication() throws Exception {
        for (String path : List.of("/api/admin/overview", "/api/admin/users", "/api/admin/deliveries")) {
            mvc.perform(get(path)).andExpect(status().isUnauthorized());
        }
    }

    @Test void nonAdminRolesAreForbidden() throws Exception {
        for (String role : List.of("CUSTOMER", "RESTAURANT", "RIDER")) {
            for (String path : List.of("/api/admin/overview", "/api/admin/users", "/api/admin/deliveries")) {
                mvc.perform(get(path).header("Authorization", "Bearer " + token(role)))
                    .andExpect(status().isForbidden());
            }
        }
    }

    @Test void adminCanReadOverviewUsersAndDeliveries() throws Exception {
        String bearer = "Bearer " + token("ADMIN");
        mvc.perform(get("/api/admin/overview").header("Authorization", bearer))
            .andExpect(status().isOk()).andExpect(jsonPath("$.orders.total").value(3));
        mvc.perform(get("/api/admin/users").header("Authorization", bearer))
            .andExpect(status().isOk()).andExpect(jsonPath("$.users[0].id").value("rider_1"));
        mvc.perform(get("/api/admin/deliveries").header("Authorization", bearer))
            .andExpect(status().isOk()).andExpect(jsonPath("$[0].status").value("PICKED_UP"));
    }

    @Test void adminControllerIsTaggedForSpringdoc() {
        var tag = AdminController.class.getAnnotation(io.swagger.v3.oas.annotations.tags.Tag.class);
        assertNotNull(tag);
        assertEquals("Admin", tag.name());
        assertEquals(3, java.util.Arrays.stream(AdminController.class.getDeclaredMethods())
            .filter(m -> m.isAnnotationPresent(io.swagger.v3.oas.annotations.Operation.class)).count());
    }
}
