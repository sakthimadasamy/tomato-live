package com.tomato.admin;

import static com.tomato.common.Api.*;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import java.util.List;
import java.util.Map;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

/**
 * Dedicated operations endpoints. All payloads are read-only; Spring Security additionally
 * restricts the entire /api/admin/** namespace to ROLE_ADMIN before reaching this controller.
 */
@RestController
@RequestMapping("/api/admin")
@Tag(name = "Admin", description = "Operations dashboard: aggregate statistics, user directory and live deliveries (ADMIN only).")
public class AdminController {
    private final AdminService admin;

    AdminController(AdminService admin) { this.admin = admin; }

    @GetMapping("/overview")
    @Operation(summary = "Order, delivery, payment, user and support ticket statistics")
    Map<String, Object> overview(@AuthenticationPrincipal Jwt jwt) {
        requireAdmin(jwt);
        return admin.overview();
    }

    @GetMapping("/users")
    @Operation(summary = "List customers, restaurants, riders and admins with rider availability and delivery stats")
    Map<String, Object> users(@AuthenticationPrincipal Jwt jwt,
            @RequestParam(required = false) String role,
            @RequestParam(required = false) String q) {
        requireAdmin(jwt);
        return admin.users(role, q);
    }

    @GetMapping("/deliveries")
    @Operation(summary = "List active deliveries (READY and PICKED_UP) with live ETA and delay reasons")
    List<Map<String, Object>> deliveries(@AuthenticationPrincipal Jwt jwt) {
        requireAdmin(jwt);
        return admin.deliveries();
    }

    private static void requireAdmin(Jwt jwt) {
        require(jwt != null && "ADMIN".equals(role(jwt)));
    }
}
