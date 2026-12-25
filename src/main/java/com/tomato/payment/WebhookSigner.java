package com.tomato.payment;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HexFormat;
import java.util.regex.Pattern;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/** HMAC-SHA256 webhook signature helper shared by the verifier and tests/simulator. */
public final class WebhookSigner {
    public static final long TOLERANCE_SECONDS = 300;
    private static final Pattern SIGNATURE = Pattern.compile("t=(\\d{1,12}),v1=([0-9a-fA-F]{64})");

    private WebhookSigner() {}

    public static String sign(String secret, byte[] raw, long timestamp) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
        mac.update((timestamp + ".").getBytes(StandardCharsets.UTF_8));
        return "t=" + timestamp + ",v1=" + HexFormat.of().formatHex(mac.doFinal(raw));
    }

    public static void verify(String header, byte[] raw, byte[] secret, long nowEpochSecond) throws Exception {
        var m = SIGNATURE.matcher(header == null ? "" : header);
        if (!m.matches() || Math.abs(nowEpochSecond - Long.parseLong(m.group(1))) > TOLERANCE_SECONDS)
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid signature");
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(secret, "HmacSHA256"));
        mac.update((m.group(1) + ".").getBytes(StandardCharsets.UTF_8));
        if (!MessageDigest.isEqual(mac.doFinal(raw), HexFormat.of().parseHex(m.group(2))))
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid signature");
    }
}
