package com.tomato.order;

import static org.junit.jupiter.api.Assertions.*;

import org.junit.jupiter.api.Test;

class OrderTransitionsTest {
    @Test void happyPathLifecycle() {
        assertTrue(OrderTransitions.legal("PLACED", "ACCEPTED", false));
        assertTrue(OrderTransitions.legal("ACCEPTED", "READY", false));
        assertFalse(OrderTransitions.legal("READY", "PICKED_UP", false), "cannot pick up without a rider");
        assertTrue(OrderTransitions.legal("READY", "PICKED_UP", true));
        assertTrue(OrderTransitions.legal("PICKED_UP", "DELIVERED", true));
        assertFalse(OrderTransitions.legal("DELIVERED", "CANCELLED", true));
        assertFalse(OrderTransitions.legal("PLACED", "READY", false), "no skipping kitchen acceptance");
    }

    @Test void cancellations() {
        assertTrue(OrderTransitions.legal("PLACED", "CANCELLED", false));
        assertTrue(OrderTransitions.legal("ACCEPTED", "CANCELLED", false));
        assertFalse(OrderTransitions.legal("READY", "CANCELLED", false));
    }

    @Test void roleAuthorization() {
        assertTrue(OrderTransitions.roleAllowed("PLACED", "ACCEPTED", "RESTAURANT"));
        assertFalse(OrderTransitions.roleAllowed("PLACED", "ACCEPTED", "CUSTOMER"));
        assertTrue(OrderTransitions.roleAllowed("PICKED_UP", "DELIVERED", "RIDER"));
        assertFalse(OrderTransitions.roleAllowed("PICKED_UP", "DELIVERED", "RESTAURANT"));
        assertTrue(OrderTransitions.roleAllowed("PLACED", "CANCELLED", "CUSTOMER"));
        assertFalse(OrderTransitions.roleAllowed("ACCEPTED", "CANCELLED", "CUSTOMER"));
        assertTrue(OrderTransitions.roleAllowed("ACCEPTED", "CANCELLED", "ADMIN"));
    }
}
