package com.tomato.support;

import static org.junit.jupiter.api.Assertions.*;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class SupportIntentTest {
    @Test void classifiesCustomerQuestions() {
        assertEquals(SupportService.Intent.ETA, SupportService.classify("How long until my food arrives?"));
        assertEquals(SupportService.Intent.PAYMENT, SupportService.classify("My card payment failed"));
        assertEquals(SupportService.Intent.CANCEL_REFUND, SupportService.classify("I want a refund and cancel my order"));
        assertEquals(SupportService.Intent.MENU, SupportService.classify("Is the margherita pizza spicy?"));
        assertEquals(SupportService.Intent.RIDER, SupportService.classify("Where is my rider?"));
        assertEquals(SupportService.Intent.ORDER_STATUS, SupportService.classify("What is the status of order_12?"));
        assertEquals(SupportService.Intent.ORDER_STATUS, SupportService.classify("Where is my order?"));
        assertEquals(SupportService.Intent.HUMAN, SupportService.classify("Let me talk to a human agent"));
        assertEquals(SupportService.Intent.GREETING, SupportService.classify("Hello!"));
        assertEquals(SupportService.Intent.GENERAL, SupportService.classify("The sky is blue in Stockholm"));
    }

    @Test void humanTakesPrecedenceOverOtherKeywords() {
        assertEquals(SupportService.Intent.HUMAN,
            SupportService.classify("I want a refund, but please escalate to a manager"));
    }

    @Test void exposesToolDefinitionsForLiveOrderLookups() {
        List<Map<String, Object>> tools = SupportService.toolDefinitions();
        assertEquals(3, tools.size());
        var names = tools.stream().map(t -> ((Map<?, ?>) t.get("function")).get("name").toString()).toList();
        assertTrue(names.contains("get_order_status"));
        assertTrue(names.contains("get_delay_reason"));
        assertTrue(names.contains("get_menu"));
    }
}
