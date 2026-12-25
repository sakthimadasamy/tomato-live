package com.tomato.auth;

import java.time.Instant;
import org.springframework.security.oauth2.jose.jws.MacAlgorithm;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.stereotype.Component;

@Component
public class Tokens {
    private final JwtEncoder encoder;

    Tokens(JwtEncoder encoder) { this.encoder = encoder; }

    public String issue(String id, String role, String name) {
        var builder = JwtClaimsSet.builder().subject(id).claim("role", role)
            .expiresAt(Instant.now().plus(java.time.Duration.ofHours(12)));
        if (name != null && !name.isBlank()) builder.claim("name", name);
        var claims = builder.build();
        return encoder.encode(JwtEncoderParameters.from(
            JwsHeader.with(MacAlgorithm.HS256).build(), claims)).getTokenValue();
    }
}
