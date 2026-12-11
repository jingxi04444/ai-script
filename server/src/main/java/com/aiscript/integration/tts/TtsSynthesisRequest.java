package com.aiscript.integration.tts;

import java.util.Map;

public record TtsSynthesisRequest(
    String text,
    VoiceProfile voice,
    String model,
    double speed,
    int pitch,
    double volume,
    String format,
    int sampleRate
) {
    public static TtsSynthesisRequest simple(String text, String voice, String model) {
        return new TtsSynthesisRequest(
            text,
            voice == null || voice.isBlank() ? null : new VoiceProfile(null, null, null, voice, voice, model),
            model,
            1,
            0,
            1,
            "mp3",
            24000
        );
    }

    public static TtsSynthesisRequest fromPayload(Map<String, Object> payload, String model) {
        Object profileValue = payload == null ? null : payload.get("voiceProfile");
        if (profileValue == null && payload != null) profileValue = payload.get("voice");
        VoiceProfile profile = VoiceProfile.from(profileValue);
        String format = text(payload, "format");
        String sampleRate = text(payload, "sampleRate");
        return new TtsSynthesisRequest(
            text(payload, "text"),
            profile,
            model,
            number(payload, "speed", 1),
            integer(payload, "pitch", 0),
            number(payload, "volume", 1),
            format.isEmpty() ? "mp3" : format,
            sampleRate.isEmpty() ? 24000 : integer(payload, "sampleRate", 24000)
        );
    }

    private static String text(Map<String, Object> payload, String key) {
        Object value = payload == null ? null : payload.get(key);
        return value == null ? "" : String.valueOf(value).trim();
    }

    private static double number(Map<String, Object> payload, String key, double fallback) {
        Object value = payload == null ? null : payload.get(key);
        if (value instanceof Number number) return number.doubleValue();
        try {
            return value == null ? fallback : Double.parseDouble(String.valueOf(value).replace("x", ""));
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }

    private static int integer(Map<String, Object> payload, String key, int fallback) {
        return (int) Math.round(number(payload, key, fallback));
    }
}
