package com.tomato.order;

/** Order state machine, shared by the API and unit tests. */
public final class OrderTransitions {
    private OrderTransitions() {}

    public static boolean legal(String from, String to, boolean riderAssigned) {
        if (from == null || to == null) return false;
        return switch (to) {
            case "ACCEPTED" -> from.equals("PLACED");
            case "READY" -> from.equals("ACCEPTED");
            case "PICKED_UP" -> from.equals("READY") && riderAssigned;
            case "DELIVERED" -> from.equals("PICKED_UP");
            case "CANCELLED" -> from.equals("PLACED") || from.equals("ACCEPTED");
            default -> false;
        };
    }

    public static boolean roleAllowed(String from, String to, String role) {
        if (role == null) return false;
        return switch (to) {
            case "ACCEPTED", "READY" -> role.equals("RESTAURANT");
            case "PICKED_UP", "DELIVERED" -> role.equals("RIDER");
            case "CANCELLED" -> role.equals("ADMIN") || role.equals("RESTAURANT")
                || (role.equals("CUSTOMER") && "PLACED".equals(from));
            default -> false;
        };
    }
}
