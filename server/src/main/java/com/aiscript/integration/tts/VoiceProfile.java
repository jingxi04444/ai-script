package com.aiscript.integration.tts;

import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.util.StringUtils;

/** A provider-neutral voice reference owned by a character. */
public record VoiceProfile(
    String providerId,
    String provider,
    String resourceId,
    String speakerId,
    String displayName,
    String model
) {
    public static VoiceProfile from(Object value) {
        if (!(value instanceof Map<?, ?> map)) {
            String speakerId = value == null ? "" : String.valueOf(value).trim();
            return StringUtils.hasText(speakerId)
                ? new VoiceProfile(null, "edge", null, speakerId, speakerId, null)
                : null;
        }
        String speakerId = text(map.get("speakerId"));
        if (!StringUtils.hasText(speakerId)) {
            speakerId = text(map.get("voice"));
        }
        if (!StringUtils.hasText(speakerId)) {
            return null;
        }
        return new VoiceProfile(
            text(map.get("providerId")),
            text(map.get("provider")),
            text(map.get("resourceId")),
            speakerId,
            text(map.get("displayName")),
            text(map.get("model"))
        );
    }

    public Map<String, Object> toMap() {
        Map<String, Object> result = new LinkedHashMap<>();
        put(result, "providerId", providerId);
        put(result, "provider", provider);
        put(result, "resourceId", resourceId);
        put(result, "speakerId", speakerId);
        put(result, "displayName", displayName);
        put(result, "model", model);
        return result;
    }

    public boolean isCustom() {
        return speakerId != null && (speakerId.startsWith("S_") || speakerId.startsWith("icl_"));
    }

    private static void put(Map<String, Object> target, String key, String value) {
        if (StringUtils.hasText(value)) target.put(key, value);
    }

    private static String text(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }
}
