package com.tomato.tracking;

/** Pure distance and ETA math used by live tracking. No Spring dependencies so it is unit-testable. */
public final class EtaCalculator {
    public static final double RIDER_SPEED_KMH = 22.0;
    public static final double EARTH_RADIUS_KM = 6371.0;
    public static final int DEFAULT_PREP_MINUTES = 12;

    private EtaCalculator() {}

    public static double haversineKm(double lat1, double lng1, double lat2, double lng2) {
        double dLat = Math.toRadians(lat2 - lat1);
        double dLng = Math.toRadians(lng2 - lng1);
        double a = Math.sin(dLat / 2) * Math.sin(dLat / 2)
            + Math.cos(Math.toRadians(lat1)) * Math.cos(Math.toRadians(lat2))
            * Math.sin(dLng / 2) * Math.sin(dLng / 2);
        return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1.0, Math.sqrt(a)));
    }

    /** Travel time in minutes, rounded up, with a 2-minute floor. */
    public static int travelMinutes(double km) {
        return Math.max(2, (int) Math.ceil(km / RIDER_SPEED_KMH * 60));
    }

    /**
     * Estimates remaining minutes from the current order status and known legs:
     * prepMinutes (kitchen), restaurant -> customer, rider -> restaurant, rider -> customer.
     * Negative/unknown distances are ignored.
     */
    public static int estimateMinutes(String status, double restaurantToCustomerKm,
            double riderToRestaurantKm, double riderToCustomerKm, int prepMinutes) {
        if ("DELIVERED".equals(status) || "CANCELLED".equals(status)) return 0;
        int prep = Math.max(0, prepMinutes);
        return switch (status == null ? "" : status) {
            case "PICKED_UP" -> cap(travelMinutes(pos(riderToCustomerKm)));
            case "READY" -> cap(Math.max(2, prep / 2)
                + travelMinutes(pos(riderToRestaurantKm) + pos(restaurantToCustomerKm)));
            case "ACCEPTED", "PLACED" -> cap(prep + travelMinutes(pos(restaurantToCustomerKm)));
            default -> cap(prep + travelMinutes(pos(restaurantToCustomerKm)));
        };
    }

    private static double pos(double value) { return Double.isFinite(value) && value > 0 ? value : 0; }

    private static int cap(int minutes) { return Math.min(120, minutes); }
}
