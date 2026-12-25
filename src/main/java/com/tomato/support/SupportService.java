package com.tomato.support;

import static com.tomato.common.Api.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tomato.tracking.TrackingService;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;

@Service
public class SupportService {
    public enum Intent { ORDER_STATUS, ETA, PAYMENT, CANCEL_REFUND, MENU, RIDER, HUMAN, GREETING, GENERAL }

    private final JdbcTemplate db;
    private final TrackingService tracking;
    private final ObjectMapper json;
    private final HttpClient http;
    private final String apiKey, baseUrl, model;

    SupportService(JdbcTemplate db, TrackingService tracking, ObjectMapper json,
            @Value("${app.ai.api-key:}") String apiKey,
            @Value("${app.ai.base-url:https://api.openai.com/v1}") String baseUrl,
            @Value("${app.ai.model:gpt-4o-mini}") String model) {
        this.db = db; this.tracking = tracking; this.json = json;
        this.http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build();
        this.apiKey = apiKey; this.baseUrl = baseUrl; this.model = model;
    }

    /** Keyword-based intent router, deterministic and unit-testable. */
    public static Intent classify(String message) {
        String m = message == null ? "" : message.toLowerCase(Locale.ROOT);
        if (m.matches("(?s).*\\b(human|agent|person|representative|manager|escalate|complain|complaint)\\b.*"))
            return Intent.HUMAN;
        if (m.matches("(?s).*\\b(refund|cancel|cancellation|money back|chargeback|wrong charge)\\b.*"))
            return Intent.CANCEL_REFUND;
        if (m.matches("(?s).*\\b(pay|payment|paid|card|upi|webhook|invoice|billing|failed)\\b.*"))
            return Intent.PAYMENT;
        if (m.matches("(?s).*\\b(eta|arrive|arrives|arriving|arrival|how long|minutes|late|delay|delayed|when|delivery time)\\b.*"))
            return Intent.ETA;
        if (m.matches("(?s).*\\b(status|order|track|where.*order|happening)\\b.*"))
            return Intent.ORDER_STATUS;
        if (m.matches("(?s).*\\b(rider|delivery partner|driver|courier|pickup|pick up|where is my rider)\\b.*"))
            return Intent.RIDER;
        if (m.matches("(?s).*\\b(menu|dish|food|price|veg|spicy|allerg|ingredient|item|recommend)\\b.*"))
            return Intent.MENU;
        if (m.matches("(?s).*\\b(hi|hello|hey|good morning|good evening|help|namaste)\\b.*"))
            return Intent.GREETING;
        return Intent.GENERAL;
    }

    public Map<String, Object> chat(Jwt jwt, String message, String orderId) {
        Intent intent = classify(message);
        Map<String, Object> order = resolveOrder(jwt, orderId);
        String reply = null;
        if (apiKey != null && !apiKey.isBlank() && intent != Intent.HUMAN) {
            reply = llmReply(jwt, message, intent, order);
        }
        if (reply == null) reply = localReply(intent, message, jwt, order);

        String ticketId = null;
        boolean escalated = intent == Intent.HUMAN;
        if (escalated || intent == Intent.GENERAL) {
            ticketId = createTicket(jwt, intent == Intent.HUMAN ? "Human agent requested" : "Support question",
                intent.name().toLowerCase(Locale.ROOT), order == null ? null : String.valueOf(order.get("id")), message);
        }
        var out = new LinkedHashMap<String, Object>();
        out.put("reply", reply);
        out.put("answer", reply); // alias used by POST /api/support/ask
        out.put("intent", intent.name());
        out.put("escalated", escalated);
        out.put("ticket_id", ticketId);
        out.put("order_id", order == null ? null : order.get("id"));
        out.put("delay_reason", order == null ? null : order.get("delay_reason"));
        out.put("delay_reason_label", order == null ? null : order.get("delay_reason_label"));
        out.put("suggestions", suggestions(intent, order));
        return out;
    }

    private String localReply(Intent intent, String message, Jwt jwt, Map<String, Object> order) {
        String name = jwt.getClaimAsString("name");
        String greet = name == null || name.isBlank() ? "Hi" : "Hi " + name.split(" ")[0];
        return switch (intent) {
            case GREETING -> greet + "! I'm Tomato, your live delivery assistant. Ask me about an order's status, "
                + "ETA, payment, menu items, or type 'talk to a human' to open a ticket.";
            case ORDER_STATUS -> order == null
                ? "You don't have an active order yet. Place an order and I can give you live status updates."
                : "Order " + order.get("id") + " from " + order.get("restaurant_name") + " is currently **"
                    + pretty(order.get("status")) + "**" + (order.get("rider_name") != null
                        ? " with rider " + order.get("rider_name") + "." : ".") + " Payment: "
                    + pretty(order.get("payment_status")) + "." + delayNote(order);
            case ETA -> order == null
                ? "No active order to estimate. Once you place one, I'll show a live ETA here."
                : "Estimated arrival for " + order.get("id") + " is **" + order.get("eta_minutes")
                    + " min** (" + order.get("remaining_km") + " km remaining). Status: "
                    + pretty(order.get("status")) + "." + delayNote(order) + " Live tracking updates automatically.";
            case RIDER -> order == null
                ? "No delivery is assigned to you right now."
                : order.get("rider_id") == null
                    ? "A rider has not been assigned to " + order.get("id") + " yet; we dispatch automatically "
                        + "as soon as the kitchen marks it ready."
                    : "Your rider is " + order.get("rider_name") + ". Live position and ETA are on the tracking map.";
            case PAYMENT -> order == null
                ? "Payments are confirmed by our signed payment webhook. Share an order ID and I'll check its payment status."
                : "Payment for " + order.get("id") + " is **" + pretty(order.get("payment_status"))
                    + "** (total " + order.get("total") + "). We only accept an order at the kitchen after payment succeeds.";
            case CANCEL_REFUND -> order == null
                ? "Orders can be cancelled while they are PLACED or ACCEPTED. Once a rider has picked up the order, "
                    + "contact support for a refund review."
                : switch (String.valueOf(order.get("status"))) {
                    case "PLACED", "ACCEPTED" -> "Your order " + order.get("id") + " is still cancellable from the "
                        + "order screen (status " + pretty(order.get("status")) + "). Any authorised payment is refunded in full.";
                    case "CANCELLED" -> "Order " + order.get("id") + " is already cancelled; refunds appear within 3-5 business days.";
                    default -> "Order " + order.get("id") + " is " + pretty(order.get("status"))
                        + " and can no longer be self-cancelled. I've noted your request — type 'human' to open a ticket.";
                };
            case MENU -> menuReply(message, order);
            case HUMAN -> "I've opened a support ticket for you. A team member will follow up shortly. "
                + "You can continue chatting here in the meantime.";
            default -> "I can help with live order status, ETAs, payment confirmation, cancellations and menu questions. "
                + "If you'd like a person instead, just say 'talk to a human'.";
        };
    }

    private static String delayNote(Map<String, Object> order) {
        if (order == null || !Boolean.TRUE.equals(order.get("delayed"))) return "";
        Object label = order.get("delay_reason_label");
        return label == null ? "" : " Delay reason: " + label + ".";
    }

    private String menuReply(String message, Map<String, Object> order) {
        String restaurantId = order == null ? null : String.valueOf(order.get("restaurant_id"));
        var rows = menuRows(restaurantId);
        if (rows.isEmpty()) return "No menu items are available right now.";
        var sb = new StringBuilder("Here's what's on the menu");
        if (order != null) sb.append(" at ").append(order.get("restaurant_name"));
        sb.append(":\n");
        for (var r : rows) sb.append("• ").append(r.get("name")).append(" — ").append(r.get("price")).append("\n");
        sb.append("Add any of these to your cart to place an order.");
        return sb.toString();
    }

    private List<Map<String, Object>> menuRows(String restaurantId) {
        if (restaurantId == null || restaurantId.isBlank())
            return db.queryForList("SELECT name, price, description FROM menu_items WHERE available=true ORDER BY price LIMIT 6");
        return db.queryForList("SELECT name, price, description FROM menu_items WHERE restaurant_id=? AND available=true "
            + "ORDER BY sort_order LIMIT 8", restaurantId);
    }

    // ---------------------------------------------------------------------
    // LLM assistant with OpenAI-compatible tool/function calling.
    // Any failure falls back to the deterministic local assistant above.
    // ---------------------------------------------------------------------

    static List<Map<String, Object>> toolDefinitions() {
        return List.of(
            function("get_order_status",
                "Fetch live status, payment status, rider, ETA and delay reason for an order.",
                Map.of("order_id", Map.of("type", "string", "description", "Order id such as order_12")),
                List.of("order_id")),
            function("get_delay_reason",
                "Classify why an order is delayed from live order data and the latest tracking note.",
                Map.of("order_id", Map.of("type", "string", "description", "Order id such as order_12")),
                List.of("order_id")),
            function("get_menu",
                "List available menu items, optionally filtered to one restaurant.",
                Map.of("restaurant_id", Map.of("type", "string", "description", "Restaurant id; omit for all restaurants")),
                List.of()));
    }

    private static Map<String, Object> function(String name, String description,
            Map<String, Object> properties, List<String> required) {
        var parameters = new LinkedHashMap<String, Object>();
        parameters.put("type", "object");
        parameters.put("properties", properties);
        if (!required.isEmpty()) parameters.put("required", required);
        return Map.of("type", "function",
            "function", Map.of("name", name, "description", description, "parameters", parameters));
    }

    private String llmReply(Jwt jwt, String message, Intent intent, Map<String, Object> order) {
        try {
            var messages = new ArrayList<Map<String, Object>>();
            String context = order == null ? "No active order is in scope."
                : "Live order context: " + json.writeValueAsString(orderToolResult(order));
            messages.add(Map.of("role", "system", "content",
                "You are Tomato, a concise, friendly food delivery support assistant. Use the live order context "
                + "and call the provided tools to fetch fresh order data before answering order-specific questions. "
                + "Never invent order details. Max 3 sentences. " + context));
            messages.add(Map.of("role", "user", "content", message));

            for (int round = 0; round < 3; round++) {
                var payload = new LinkedHashMap<String, Object>();
                payload.put("model", model);
                payload.put("temperature", 0.3);
                payload.put("messages", messages);
                payload.put("tools", toolDefinitions());
                payload.put("tool_choice", "auto");
                HttpResponse<String> res = postChat(json.writeValueAsString(payload));
                if (res == null || res.statusCode() != 200) return null;
                JsonNode root = json.readTree(res.body());
                JsonNode msg = root.path("choices").path(0).path("message");
                JsonNode calls = msg.path("tool_calls");
                if (calls.isArray() && !calls.isEmpty()) {
                    var assistant = new LinkedHashMap<String, Object>();
                    assistant.put("role", "assistant");
                    assistant.put("content", msg.path("content").isNull() ? "" : msg.path("content").asText(""));
                    assistant.put("tool_calls", calls);
                    messages.add(assistant);
                    for (JsonNode call : calls) {
                        String callId = call.path("id").asText("call_" + round);
                        String name = call.path("function").path("name").asText("");
                        String args = call.path("function").path("arguments").asText("{}");
                        messages.add(Map.of("role", "tool", "tool_call_id", callId,
                            "content", executeTool(jwt, name, args, order)));
                    }
                    continue;
                }
                String content = msg.path("content").asText(null);
                return content == null || content.isBlank() ? null : content;
            }
        } catch (Exception ignored) { /* fall back to local assistant */ }
        return null;
    }

    private HttpResponse<String> postChat(String body) throws Exception {
        var req = HttpRequest.newBuilder(URI.create(baseUrl.replaceAll("/$", "") + "/chat/completions"))
            .timeout(Duration.ofSeconds(12))
            .header("Content-Type", "application/json")
            .header("Authorization", "Bearer " + apiKey)
            .POST(HttpRequest.BodyPublishers.ofString(body)).build();
        return http.send(req, HttpResponse.BodyHandlers.ofString());
    }

    /** Executes a model-requested tool locally, using the same authorization rules as the API. */
    String executeTool(Jwt jwt, String name, String argsJson, Map<String, Object> fallbackOrder) {
        try {
            JsonNode args = json.readTree(argsJson == null || argsJson.isBlank() ? "{}" : argsJson);
            if (name == null) name = "";
            switch (name) {
                case "get_order_status", "get_delay_reason" -> {
                    String orderId = args.path("order_id").asText("");
                    if (orderId.isBlank() && fallbackOrder != null) orderId = String.valueOf(fallbackOrder.get("id"));
                    Map<String, Object> snap = authorizedSnapshot(jwt, orderId);
                    if (snap == null) return json.writeValueAsString(Map.of("error", "order_not_found_or_not_authorized"));
                    return json.writeValueAsString(orderToolResult(snap));
                }
                case "get_menu" -> {
                    String restaurantId = args.path("restaurant_id").asText("");
                    return json.writeValueAsString(Map.of("items", menuRows(restaurantId)));
                }
                default -> { return json.writeValueAsString(Map.of("error", "unknown_tool")); }
            }
        } catch (Exception e) {
            return "{\"error\":\"tool_failed\"}";
        }
    }

    private Map<String, Object> authorizedSnapshot(Jwt jwt, String orderId) {
        if (orderId == null || orderId.isBlank()) return null;
        var snap = tracking.snapshot(orderId);
        if (snap == null || !canView(jwt, snap)) return null;
        return snap;
    }

    private Map<String, Object> orderToolResult(Map<String, Object> snap) {
        var out = new LinkedHashMap<String, Object>();
        out.put("order_id", snap.get("id"));
        out.put("status", snap.get("status"));
        out.put("payment_status", snap.get("payment_status"));
        out.put("total", snap.get("total"));
        out.put("eta_minutes", snap.get("eta_minutes"));
        out.put("remaining_km", snap.get("remaining_km"));
        out.put("restaurant", snap.get("restaurant_name"));
        out.put("rider", snap.get("rider_name"));
        out.put("delayed", snap.get("delayed"));
        out.put("delay_reason", snap.get("delay_reason"));
        out.put("delay_reason_label", snap.get("delay_reason_label"));
        return out;
    }

    // ---------------------------------------------------------------------
    // Support tickets
    // ---------------------------------------------------------------------

    public String createTicket(Jwt jwt, String subject, String category, String orderId, String message) {
        if (orderId != null && !orderId.isBlank()) {
            var snap = tracking.snapshot(orderId);
            if (snap == null) throw error(HttpStatus.NOT_FOUND, "Order not found");
            require(canView(jwt, snap));
        }
        String id = "ticket_" + db.queryForObject("SELECT nextval('seq_ticket')", Long.class);
        db.update("INSERT INTO support_tickets(id, user_id, role, order_id, category, subject) VALUES (?,?,?,?,?,?)",
            id, jwt.getSubject(), role(jwt), orderId, category == null ? "general" : category,
            subject == null ? "Support request" : subject);
        db.update("INSERT INTO support_messages(ticket_id, sender, body) VALUES (?,?,?)", id, jwt.getSubject(), message);
        return id;
    }

    public List<Map<String, Object>> tickets(Jwt jwt) {
        if (role(jwt).equals("ADMIN"))
            return db.queryForList("SELECT * FROM support_tickets ORDER BY created_at DESC LIMIT 100");
        return db.queryForList("SELECT * FROM support_tickets WHERE user_id=? ORDER BY created_at DESC LIMIT 100",
            jwt.getSubject());
    }

    public Map<String, Object> ticket(Jwt jwt, String id) {
        var rows = db.queryForList("SELECT * FROM support_tickets WHERE id=?", id);
        if (rows.isEmpty()) throw error(HttpStatus.NOT_FOUND, "Ticket not found");
        var t = rows.get(0);
        require(role(jwt).equals("ADMIN") || jwt.getSubject().equals(t.get("user_id")));
        var out = new LinkedHashMap<String, Object>(t);
        out.put("messages", db.queryForList("SELECT id, sender, body, created_at::text FROM support_messages "
            + "WHERE ticket_id=? ORDER BY id", id));
        return out;
    }

    public void reply(Jwt jwt, String id, String message) {
        ticket(jwt, id); // access check
        db.update("INSERT INTO support_messages(ticket_id, sender, body) VALUES (?,?,?)",
            id, jwt.getSubject(), message);
        db.update("UPDATE support_tickets SET status=?, updated_at=now() WHERE id=?",
            role(jwt).equals("ADMIN") ? "ANSWERED" : "OPEN", id);
    }

    public Map<String, Object> setStatus(String id, String status) {
        if (db.update("UPDATE support_tickets SET status=?, updated_at=now() WHERE id=?", status, id) == 0)
            throw error(HttpStatus.NOT_FOUND, "Ticket not found");
        return ticketForAdmin(id);
    }

    private Map<String, Object> ticketForAdmin(String id) {
        var rows = db.queryForList("SELECT * FROM support_tickets WHERE id=?", id);
        if (rows.isEmpty()) throw error(HttpStatus.NOT_FOUND, "Ticket not found");
        return rows.get(0);
    }

    private Map<String, Object> resolveOrder(Jwt jwt, String orderId) {
        String id = orderId;
        if (id == null || id.isBlank()) {
            String column = switch (role(jwt)) {
                case "RESTAURANT" -> "restaurant_id";
                case "RIDER" -> "rider_id";
                default -> "customer_id";
            };
            var rows = db.queryForList("SELECT id FROM orders WHERE " + column
                + "=? ORDER BY created_at DESC LIMIT 1", jwt.getSubject());
            if (rows.isEmpty()) return null;
            id = (String) rows.get(0).get("id");
        }
        var snap = tracking.snapshot(id);
        if (snap == null) throw error(HttpStatus.NOT_FOUND, "Order not found");
        require(canView(jwt, snap));
        return snap;
    }

    private List<String> suggestions(Intent intent, Map<String, Object> order) {
        return switch (intent) {
            case GREETING -> List.of("Where is my order?", "What's on the menu?", "Talk to a human");
            case ETA, RIDER, ORDER_STATUS -> order != null
                ? List.of("Is payment confirmed?", "How do I cancel?", "Talk to a human")
                : List.of("What's on the menu?", "How do payments work?");
            case PAYMENT -> List.of("Where is my order?", "Talk to a human");
            case CANCEL_REFUND -> List.of("Where is my order?", "Talk to a human");
            default -> List.of("Where is my order?", "What's on the menu?", "Talk to a human");
        };
    }

    private static String pretty(Object status) {
        return status == null ? "UNKNOWN" : String.valueOf(status).replace('_', ' ');
    }
}
