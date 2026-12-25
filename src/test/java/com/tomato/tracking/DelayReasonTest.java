package com.tomato.tracking;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;

class DelayReasonTest {
    @Test void finishedOrdersHaveNoDelay() {
        assertEquals(DelayReason.NONE,
            DelayReason.diagnose("DELIVERED", "PAID", true, 90, 1, 12, 4, "traffic was bad"));
        assertEquals(DelayReason.NONE,
            DelayReason.diagnose("CANCELLED", "PENDING", false, 9, 9, 12, 4, null));
    }

    @Test void classifiesFreeTextNotes() {
        assertEquals(DelayReason.TRAFFIC, DelayReason.classifyText("Heavy traffic near Silk Board"));
        assertEquals(DelayReason.WEATHER, DelayReason.classifyText("Heavy rain, rider is slow"));
        assertEquals(DelayReason.ADDRESS_ISSUE, DelayReason.classifyText("Gate is locked and customer not answering"));
        assertEquals(DelayReason.PAYMENT_PENDING, DelayReason.classifyText("Payment not paid yet"));
        assertEquals(DelayReason.HIGH_DEMAND, DelayReason.classifyText("Kitchen is very busy with rush orders"));
        assertEquals(DelayReason.KITCHEN_PREP, DelayReason.classifyText("Chef is still cooking"));
        assertEquals(DelayReason.RIDER_DELAYED, DelayReason.classifyText("Rider late after vehicle breakdown"));
        assertNull(DelayReason.classifyText("everything looks fine"));
    }

    @Test void infersReasonFromOrderState() {
        assertEquals(DelayReason.PAYMENT_PENDING,
            DelayReason.diagnose("PLACED", "PENDING", false, 8, 8, 12, 4, null));
        assertEquals(DelayReason.KITCHEN_PREP,
            DelayReason.diagnose("PLACED", "PAID", false, 25, 25, 12, 4, null));
        assertEquals(DelayReason.AWAITING_RIDER,
            DelayReason.diagnose("READY", "PAID", false, 20, 5, 12, 4, null));
        assertEquals(DelayReason.RIDER_DELAYED,
            DelayReason.diagnose("READY", "PAID", true, 30, 40, 12, 4, null));
        assertEquals(DelayReason.NONE,
            DelayReason.diagnose("ACCEPTED", "PAID", false, 5, 1, 12, 4, null));
    }

    @Test void noteOverridesInferredReason() {
        assertEquals(DelayReason.TRAFFIC,
            DelayReason.diagnose("PICKED_UP", "PAID", true, 60, 30, 12, 8, "Stuck in traffic"));
    }

    @Test void labelsAreHumanReadable() {
        assertTrue(DelayReason.label(DelayReason.TRAFFIC).toLowerCase().contains("traffic"));
        assertEquals("No delay", DelayReason.label(null));
    }
}
