package com.aiscript.integration.provider;

import java.util.List;
import java.util.Map;
import org.springframework.util.StringUtils;

/**
 * 把后台配置的模型参数应用到大模型请求上。
 *
 * <p>每行含义：name 字段名称、field 参数字段、value 输入值、asParam 是否作为参数、
 * showInCanvas 是否在画布参数里展示（仅影响前端展示，不影响是否发送）。</p>
 *
 * <p>asParam=true 时以 {field: value} 放进请求体；否则以“字段名称 输入值”追加到提示词。</p>
 */
public final class ModelParamsApplier {
    private ModelParamsApplier() {
    }

    @SuppressWarnings("unchecked")
    public static List<Map<String, Object>> params(Map<String, Object> providerConfig) {
        if (providerConfig == null) {
            return List.of();
        }
        Object value = providerConfig.get("model_params");
        if (!(value instanceof List<?> list)) {
            return List.of();
        }
        return list.stream()
            .filter(item -> item instanceof Map<?, ?>)
            .map(item -> (Map<String, Object>) item)
            .toList();
    }

    public static void apply(Map<String, Object> payload, Map<String, Object> providerConfig) {
        apply(payload, providerConfig, Map.of());
    }

    /**
     * @param options 节点数据，可包含 modelParams 覆盖某个字段的取值（画布上修改后的值）
     */
    public static void apply(
        Map<String, Object> payload,
        Map<String, Object> providerConfig,
        Map<String, Object> options
    ) {
        if (payload == null) {
            return;
        }
        Map<?, ?> overrides = options != null && options.get("modelParams") instanceof Map<?, ?> map
            ? map
            : Map.of();
        for (Map<String, Object> rule : params(providerConfig)) {
            String field = text(rule.get("field"));
            Object override = StringUtils.hasText(field) ? overrides.get(field) : null;
            // 输入值可能是逗号分隔的候选列表，未在画布选择时取第一个作为默认值
            String configured = text(rule.get("value"));
            String fallback = configured.split("[,，]")[0].trim();
            String value = override != null && StringUtils.hasText(String.valueOf(override))
                ? String.valueOf(override).trim()
                : fallback;
            if (!StringUtils.hasText(value)) {
                continue;
            }
            String name = text(rule.get("name"));
            if (asParam(rule.get("asParam"))) {
                payload.put(StringUtils.hasText(field) ? field : name, coerce(value));
            } else {
                String label = StringUtils.hasText(name) ? name : field;
                if (!StringUtils.hasText(label)) {
                    continue;
                }
                String current = payload.get("prompt") == null ? "" : String.valueOf(payload.get("prompt"));
                String separator = StringUtils.hasText(current) ? "，" : "";
                payload.put("prompt", current + separator + label + " " + value);
            }
        }
    }

    private static boolean asParam(Object value) {
        if (value instanceof Boolean bool) {
            return bool;
        }
        return value != null && "true".equalsIgnoreCase(String.valueOf(value).trim());
    }

    /** 纯整数按数字下发，避免 n、duration 这类字段被厂商拒绝 */
    private static Object coerce(String value) {
        if ("true".equalsIgnoreCase(value)) return true;
        if ("false".equalsIgnoreCase(value)) return false;
        if (value.matches("-?\\d+")) {
            try {
                return Integer.parseInt(value);
            } catch (NumberFormatException ignored) {
                return value;
            }
        }
        return value;
    }

    private static String text(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }
}
