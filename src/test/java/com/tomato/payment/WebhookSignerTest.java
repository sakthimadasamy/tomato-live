package com.tomato.payment;

import static org.junit.jupiter.api.Assertions.*;

import java.nio.charset.StandardCharsets;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class WebhookSignerTest {
    private static final String SECRET = "tomato-local-webhook-secret";
    private static final byte[] RAW = "{\"id\":\"evt_1\",\"type\":\"payment.succeeded\"}".getBytes(StandardCharsets.UTF_8);

    @Test void validSignaturePasses() throws Exception {
        long now = 1_700_000_000L;
        String header = WebhookSigner.sign(SECRET, RAW, now);
        assertDoesNotThrow(() -> WebhookSigner.verify(header, RAW, SECRET.getBytes(StandardCharsets.UTF_8), now + 120));
    }

    @Test void tamperedBodyIsRejected() throws Exception {
        long now = 1_700_000_000L;
        String header = WebhookSigner.sign(SECRET, RAW, now);
        byte[] tampered = "{\"id\":\"evt_2\",\"type\":\"payment.succeeded\"}".getBytes(StandardCharsets.UTF_8);
        assertThrows(ResponseStatusException.class,
            () -> WebhookSigner.verify(header, tampered, SECRET.getBytes(StandardCharsets.UTF_8), now));
    }

    @Test void oldTimestampIsRejected() throws Exception {
        long now = 1_700_000_000L;
        String header = WebhookSigner.sign(SECRET, RAW, now - 400);
        assertThrows(ResponseStatusException.class,
            () -> WebhookSigner.verify(header, RAW, SECRET.getBytes(StandardCharsets.UTF_8), now));
    }

    @Test void missingOrMalformedHeaderIsRejected() {
        assertThrows(ResponseStatusException.class,
            () -> WebhookSigner.verify(null, RAW, SECRET.getBytes(StandardCharsets.UTF_8), 1_700_000_000L));
        assertThrows(ResponseStatusException.class,
            () -> WebhookSigner.verify("t=1,v1=deadbeef", RAW, SECRET.getBytes(StandardCharsets.UTF_8), 1_700_000_000L));
    }
}
