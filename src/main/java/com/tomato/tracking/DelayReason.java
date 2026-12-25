package com.tomato.tracking;

import java.util.Locale;
import java.util.Map;

/**
 * Deterministic delay-reason classification from live order state and free-text notes.
 * Pure functions so the rules are unit-testable without Spring, Redis or a database.
 */
public final class DelayReason {
    public static final String NONE = "NONE";
    public static final String KITCHEN_PREP = "KITCHEN_PREP";
    public static final String AWAITING_RIDER = "AWAITING_RIDER";
    public static final String RIDER_DELAYED = "RIDER_DELAYED";
    public static final String TRAFFIC = "TRAFFIC";
    public static final String WEATHER = "WEATHER";
    public static final String HIGH_DEMAND = "HIGH_DEMAND";
    public static final String ADDRESS_ISSUE = "ADDRESS_ISSUE";
    public static final String PAYMENT_PENDING = "PAYMENT_PENDING";
    public static final String UNKNOWN = "UNKNOWN";

    private static final Map<String, String> LABELS = Map.ofEntries(
        Map.entry(NONE, "No delay"),
        Map.entry(KITCHEN_PREP, "The kitchen is still preparing your order"),
        Map.entry(AWAITING_RIDER, "Waiting for a nearby rider to accept the order"),
        Map.entry(RIDER_DELAYED, "The rider is running behind schedule"),
        Map.entry(TRAFFIC, "Heavy traffic on the route"),
        Map.entry(WEATHER, "Bad weather conditions"),
        Map.entry(HIGH_DEMAND, "The kitchen is experiencing high demand"),
        Map.entry(ADDRESS_ISSUE, "The rider is having trouble locating the delivery address"),
        Map.entry(PAYMENT_PENDING, "Payment confirmation is still pending"),
        Map.entry(UNKNOWN, "Delivery is delayed"));

    private DelayReason() {}

    public static String label(String reason) {
        return reason == null ? LABELS.get(NONE) : LABELS.getOrDefault(reason, LABELS.get(UNKNOWN));
    }

    /** Classifies an operator/rider note, or returns null when the text does not name a cause. */
    public static String classifyText(String text) {
        if (text == null || text.isBlank()) return null;
        String t = text.toLowerCase(Locale.ROOT);
        if (has(t, "traffic", "jam", "congestion", "road closed", "accident", "diversion", "roadwork"))
            return TRAFFIC;
        if (has(t, "rain", "storm", "weather", "flood", "fog", "heatwave", "heat wave"))
            return WEATHER;
        if (has(t, "address", "landmark", "gate", "unreachable", "wrong location", "can't find",
                "cannot find", "not answering", "phone"))
            return ADDRESS_ISSUE;
        if (has(t, "payment", "unpaid", "not paid"))
            return PAYMENT_PENDING;
        if (has(t, "busy", "rush", "queue", "high demand", "peak", "many orders", "overload"))
            return HIGH_DEMAND;
        if (has(t, "kitchen", "preparing", "cooking", "chef", "not ready", "restaurant delay"))
            return KITCHEN_PREP;
        if (has(t, "rider delayed", "rider late", "rider stuck", "rider held", "delivery delayed",
                "flat tyre", "flat tire", "vehicle breakdown", "breakdown"))
            return RIDER_DELAYED;
        return null;
    }

    /**
     * Picks the most likely reason an in-flight order is delayed.
     *
     * @param status             current order status
     * @param paymentStatus      PENDING or PAID
     * @param riderAssigned      whether a rider has accepted the order
     * @param ageMinutes         minutes since the order was created
     * @param sinceUpdateMinutes minutes since the last status change
     * @param prepMinutes        kitchen prep estimate
     * @param restToCustomerKm   straight-line restaurant to customer distance
     * @param latestNote         most recent tracking note, if any
     * @return one of the reason constants; {@link #NONE} when the order is on track
     */
    public static String diagnose(String status, String paymentStatus, boolean riderAssigned,
            double ageMinutes, double sinceUpdateMinutes, int prepMinutes,
            double restToCustomerKm, String latestNote) {
        if (status == null) return UNKNOWN;
        if (status.equals("DELIVERED") || status.equals("CANCELLED")) return NONE;
        if ("PENDING".equals(paymentStatus) && ageMinutes > 5) return PAYMENT_PENDING;
        String fromNote = classifyText(latestNote);
        if (fromNote != null) return fromNote;

        double travel = EtaCalculator.travelMinutes(Math.max(0, restToCustomerKm));
        double age = Math.max(0, ageMinutes);
        double sinceUpdate = Math.max(0, sinceUpdateMinutes);
        return switch (status) {
            case "PLACED" -> age > prepMinutes + 5 ? KITCHEN_PREP : NONE;
            case "ACCEPTED" -> age > prepMinutes + 8 ? KITCHEN_PREP : NONE;
            case "READY" -> !riderAssigned
                ? (sinceUpdate > 2 ? AWAITING_RIDER : NONE)
                : (sinceUpdate > travel + 10 ? RIDER_DELAYED : NONE);
            case "PICKED_UP" -> age > prepMinutes + travel * 2 + 10 ? RIDER_DELAYED : NONE;
            default -> UNKNOWN;
        };
    }

    private static boolean has(String text, String... needles) {
        for (String n : needles) if (text.contains(n)) return true;
        return false;
    }
}
