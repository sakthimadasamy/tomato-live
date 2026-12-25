package com.tomato.common;

import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.server.ResponseStatusException;

public final class Api {
    private Api() {}

    public static ResponseStatusException error(HttpStatus status, String message) {
        return new ResponseStatusException(status, message);
    }

    public static void require(boolean allowed) {
        if (!allowed) throw error(HttpStatus.FORBIDDEN, "Not allowed");
    }

    public static String role(Jwt jwt) { return jwt.getClaimAsString("role"); }

    /** Access rule shared by order detail, tracking, SSE and support context. */
    public static boolean canView(Jwt jwt, Map<String, Object> order) {
        String me = jwt.getSubject();
        return role(jwt).equals("ADMIN") || me.equals(order.get("customer_id"))
            || me.equals(order.get("restaurant_id")) || me.equals(order.get("rider_id"));
    }
}
