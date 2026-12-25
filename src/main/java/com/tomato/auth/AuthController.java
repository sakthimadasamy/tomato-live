package com.tomato.auth;

import static com.tomato.common.Api.role;

import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/auth")
public class AuthController {
    public record RegisterRequest(@NotBlank @Size(max = 80) String name,
        @NotBlank @Email String email, @NotBlank @Size(min = 8, max = 100) String password,
        @NotBlank String role, String restaurantName, String cuisine, String description,
        String address, @DecimalMin("-85") @DecimalMax("85") Double lat,
        @DecimalMin("-180") @DecimalMax("180") Double lng,
        @Min(1) @Max(10) Integer capacity) {}

    public record LoginRequest(@NotBlank String email, @NotBlank String password) {}

    private final AuthService auth;

    AuthController(AuthService auth) { this.auth = auth; }

    @PostMapping("/register")
    Map<String, Object> register(@Valid @RequestBody RegisterRequest q) {
        return auth.register(new AuthService.Register(q.name(), q.email(), q.password(), q.role(),
            q.restaurantName(), q.cuisine(), q.description(), q.address(), q.lat(), q.lng(), q.capacity()));
    }

    @PostMapping("/login")
    Map<String, Object> login(@Valid @RequestBody LoginRequest q) {
        return auth.login(new AuthService.Login(q.email(), q.password()));
    }

    @GetMapping("/me")
    Map<String, Object> me(@AuthenticationPrincipal Jwt jwt) {
        return auth.profile(jwt.getSubject(), role(jwt));
    }
}
