package com.tomato.tracking;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;

class EtaCalculatorTest {
    @Test void haversineBetweenKnownCities() {
        // Bengaluru -> Mysuru is roughly 128 km straight-line (~145 km by road)
        double km = EtaCalculator.haversineKm(12.9716, 77.5946, 12.2958, 76.6394);
        assertTrue(km > 120 && km < 135, "expected ~128 km, got " + km);
        assertEquals(0, EtaCalculator.haversineKm(12.9716, 77.5946, 12.9716, 77.5946), 1e-9);
    }

    @Test void travelMinutesRoundsUpWithFloor() {
        assertEquals(2, EtaCalculator.travelMinutes(0));
        assertEquals(2, EtaCalculator.travelMinutes(0.1));
        assertEquals(30, EtaCalculator.travelMinutes(11)); // 11/22*60 = 30
        assertEquals(31, EtaCalculator.travelMinutes(11.01));
    }

    @Test void statusSpecificEstimates() {
        int prep = 10;
        double r2c = 5.5, rider2rest = 2.2, rider2cust = 5.5;
        assertEquals(0, EtaCalculator.estimateMinutes("DELIVERED", r2c, rider2rest, rider2cust, prep));
        assertEquals(0, EtaCalculator.estimateMinutes("CANCELLED", r2c, rider2rest, rider2cust, prep));
        assertEquals(25, EtaCalculator.estimateMinutes("PLACED", r2c, rider2rest, rider2cust, prep));
        assertEquals(25, EtaCalculator.estimateMinutes("ACCEPTED", r2c, rider2rest, rider2cust, prep));
        int ready = EtaCalculator.estimateMinutes("READY", r2c, rider2rest, rider2cust, prep);
        assertTrue(ready >= 20 && ready <= 30, "ready ETA=" + ready);
        assertEquals(15, EtaCalculator.estimateMinutes("PICKED_UP", r2c, rider2rest, rider2cust, prep));
    }

    @Test void unknownDistancesAreCapped() {
        assertEquals(2, EtaCalculator.estimateMinutes("PICKED_UP", 0, -1, Double.NaN, 12));
        assertEquals(120, EtaCalculator.estimateMinutes("PLACED", 1000, 0, 0, 20));
    }
}
