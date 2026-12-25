package com.tomato.support;

import static com.tomato.common.Api.role;

import com.fasterxml.jackson.annotation.JsonAlias;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.List;
import java.util.Map;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/support")
public class SupportController {
    public record ChatRequest(@NotBlank @Size(max = 2000) String message,
        @JsonAlias("orderId") String orderId) {}
    public record TicketRequest(@NotBlank @Size(max = 200) String subject, String category,
        @JsonAlias("orderId") String orderId, @NotBlank String message) {}
    public record ReplyRequest(@NotBlank @Size(max = 2000) String body) {}
    public record StatusRequest(@NotBlank String status) {}

    private final SupportService support;

    SupportController(SupportService support) { this.support = support; }

    /** /ask is the evaluation contract alias for /chat; both return the same payload. */
    @PostMapping({"/chat", "/ask"})
    Map<String, Object> chat(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody ChatRequest q) {
        return support.chat(jwt, q.message(), q.orderId());
    }

    @GetMapping("/tickets")
    List<Map<String, Object>> tickets(@AuthenticationPrincipal Jwt jwt) {
        return support.tickets(jwt);
    }

    @PostMapping("/tickets")
    Map<String, Object> create(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody TicketRequest q) {
        String orderId = q.orderId() == null || q.orderId().isBlank() ? null : q.orderId();
        String id = support.createTicket(jwt, q.subject(), q.category(), orderId, q.message());
        return support.ticket(jwt, id);
    }

    @GetMapping("/tickets/{id}")
    Map<String, Object> ticket(@AuthenticationPrincipal Jwt jwt, @PathVariable String id) {
        return support.ticket(jwt, id);
    }

    @PostMapping("/tickets/{id}/messages")
    Map<String, Object> reply(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
            @Valid @RequestBody ReplyRequest q) {
        support.reply(jwt, id, q.body());
        return support.ticket(jwt, id);
    }

    @PatchMapping("/tickets/{id}")
    Map<String, Object> status(@AuthenticationPrincipal Jwt jwt, @PathVariable String id,
            @Valid @RequestBody StatusRequest q) {
        if (!role(jwt).equals("ADMIN")) throw com.tomato.common.Api.error(
            org.springframework.http.HttpStatus.FORBIDDEN, "Not allowed");
        String status = q.status().toUpperCase(java.util.Locale.ROOT);
        if (!java.util.List.of("OPEN", "ANSWERED", "RESOLVED", "CLOSED").contains(status))
            throw com.tomato.common.Api.error(org.springframework.http.HttpStatus.BAD_REQUEST, "Invalid ticket status");
        return support.setStatus(id, status);
    }
}
