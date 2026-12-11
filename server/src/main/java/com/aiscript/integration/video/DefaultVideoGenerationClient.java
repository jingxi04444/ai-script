package com.aiscript.integration.video;

import com.aiscript.common.exception.BusinessException;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.framework.secret.SecretCipherService;
import com.aiscript.integration.provider.AsyncProviderJobClient;
import com.aiscript.integration.provider.ModelParamsApplier;
import com.aiscript.modules.system.entity.SysApiProviderConfig;
import com.aiscript.modules.system.service.ProviderConfigService;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

@Component
public class DefaultVideoGenerationClient implements VideoGenerationClient {
    private final ProviderConfigService providerConfigService;
    private final SecretCipherService secretCipherService;
    private final HttpClient httpClient;
    private final AsyncProviderJobClient asyncProviderJobClient;

    public DefaultVideoGenerationClient(
        ProviderConfigService providerConfigService,
        SecretCipherService secretCipherService,
        AsyncProviderJobClient asyncProviderJobClient
    ) {
        this.providerConfigService = providerConfigService;
        this.secretCipherService = secretCipherService;
        this.httpClient = HttpClient.newHttpClient();
        this.asyncProviderJobClient = asyncProviderJobClient;
    }

    @Override
    public String generateVideo(String prompt) {
        return generateVideo(prompt, null);
    }

    @Override
    public String generateVideo(String prompt, String model) {
        Map<String, Object> result = generateVideoResult(prompt, model);
        if ("pending".equals(result.get("status"))) {
            throw new BusinessException("视频 Provider 返回异步任务，请使用工作流异步接口");
        }
        return String.valueOf(result.get("assetUrl"));
    }

    @Override
    public Map<String, Object> generateVideoResult(String prompt, String model) {
        return generateVideoResult(prompt, model, Map.of());
    }

    @Override
    public Map<String, Object> generateVideoResult(String prompt, String model, Map<String, Object> options) {
        SysApiProviderConfig provider = providerConfigService.resolveEnabled("video", model);
        if (provider == null) {
            throw new BusinessException("未配置视频生成Provider");
        }
        Map<String, Object> effectiveOptions = new LinkedHashMap<>(
            options == null ? Map.of() : options
        );
        double requestedDuration = decimalOption(effectiveOptions, "durationSeconds", 0);
        if (requestedDuration > 0) {
            int providerDuration = providerDuration(provider, requestedDuration);
            Map<String, Object> modelParams = new LinkedHashMap<>();
            if (effectiveOptions.get("modelParams") instanceof Map<?, ?> values) {
                values.forEach((key, value) -> modelParams.put(String.valueOf(key), value));
            }
            modelParams.put("duration", String.valueOf(providerDuration));
            effectiveOptions.put("modelParams", modelParams);
            effectiveOptions.put("durationSeconds", providerDuration);
            effectiveOptions.put("targetDurationSeconds", requestedDuration);
        }
        // 专用适配器可以覆盖提交地址与请求体，例如火山方舟要求 content[] 结构
        String submitUrl = asyncProviderJobClient.submissionUrl(provider);
        if (!StringUtils.hasText(submitUrl)) {
            submitUrl = provider.getEndpointUrl();
        }
        if (!StringUtils.hasText(submitUrl)) {
            throw new BusinessException("视频生成Provider未配置接口地址");
        }
        // 先把提示词类参数拼好，再交给厂商适配器（方舟会把提示词放进 content.text）
        Map<String, Object> mapped = new LinkedHashMap<>();
        mapped.put("prompt", prompt == null ? "" : prompt);
        ModelParamsApplier.apply(mapped, JsonUtils.toMap(provider.getConfigJson()), effectiveOptions);
        String effectivePrompt = String.valueOf(mapped.get("prompt"));
        java.util.List<String> referenceUrls = new java.util.ArrayList<>();
        if (!effectiveOptions.isEmpty()) {
            Object single = effectiveOptions.get("assetUrl");
            if (single instanceof String text && StringUtils.hasText(text)) referenceUrls.add(text);
            Object list = effectiveOptions.get("referenceUrls");
            if (list instanceof java.util.List<?> values) {
                values.stream().filter(String.class::isInstance).map(String.class::cast)
                    .filter(StringUtils::hasText).forEach(referenceUrls::add);
            }
            Object uploaded = effectiveOptions.get("uploadedReferences");
            if (uploaded instanceof java.util.List<?> values) {
                values.stream()
                    .filter(java.util.Map.class::isInstance)
                    .map(java.util.Map.class::cast)
                    .map(value -> value.get("url"))
                    .filter(String.class::isInstance)
                    .map(String.class::cast)
                    .filter(StringUtils::hasText)
                    .forEach(referenceUrls::add);
            }
        }
        Map<String, Object> adapterPayload = asyncProviderJobClient.submissionPayload(
            provider, effectivePrompt, model, referenceUrls, effectiveOptions
        );
        Map<String, Object> submitPayload = adapterPayload == null
            ? payload(effectivePrompt, model, provider)
            : new LinkedHashMap<>(adapterPayload);
        mapped.forEach((key, value) -> {
            if (!"prompt".equals(key)) {
                submitPayload.put(key, value);
            }
        });
        HttpRequest.Builder builder = HttpRequest.newBuilder()
            .uri(URI.create(submitUrl))
            .timeout(Duration.ofMillis(provider.getTimeoutMs() == null ? 60000 : provider.getTimeoutMs()))
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(JsonUtils.toJson(submitPayload)));
        if (StringUtils.hasText(provider.getApiKeyEncrypted())) {
            builder.header("Authorization", "Bearer " + secretCipherService.decrypt(provider.getApiKeyEncrypted()));
        }
        try {
            HttpResponse<String> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                String detail = response.body() == null ? "" : response.body().trim();
                if (detail.length() > 800) detail = detail.substring(0, 800);
                throw new BusinessException(
                    "视频生成Provider调用失败：" + response.statusCode()
                        + (StringUtils.hasText(detail) ? " " + detail : "")
                );
            }
            Map<String, Object> body = JsonUtils.toMap(response.body());
            if (asyncProviderJobClient.enabled(provider)) {
                return asyncProviderJobClient.acceptSubmission(provider, body);
            }
            Object data = body.get("data");
            if (data instanceof Map<?, ?> dataMap && dataMap.get("url") != null) {
                return Map.of("assetUrl", String.valueOf(dataMap.get("url")));
            }
            Object url = body.get("url");
            if (url == null || !StringUtils.hasText(String.valueOf(url))) {
                throw new BusinessException("视频 Provider 未返回可识别的视频地址");
            }
            return Map.of("assetUrl", String.valueOf(url));
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new BusinessException("视频生成Provider调用被中断");
        } catch (BusinessException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new BusinessException("视频生成Provider调用失败：" + ex.getMessage());
        }
    }

    private Map<String, Object> payload(String prompt, String model, SysApiProviderConfig provider) {
        Map<String, Object> payload = new java.util.LinkedHashMap<>();
        Map<String, Object> config = JsonUtils.toMap(provider.getConfigJson());
        Object configuredModel = config.get("model");
        if (configuredModel != null) payload.put("model", configuredModel);
        else if (StringUtils.hasText(model)) payload.put("model", model);
        payload.put("prompt", prompt == null ? "" : prompt);
        return payload;
    }

    int providerDuration(SysApiProviderConfig provider, double requested) {
        Map<String, Object> config = JsonUtils.toMap(provider.getConfigJson());
        Object rules = config.get("model_params");
        if (rules instanceof java.util.List<?> list) {
            for (Object item : list) {
                if (!(item instanceof Map<?, ?> rule)
                    || !"duration".equals(String.valueOf(rule.get("field")))) {
                    continue;
                }
                java.util.List<Integer> supported = java.util.Arrays.stream(
                        String.valueOf(rule.get("value")).split("[,，]")
                    )
                    .map(String::trim)
                    .filter(candidate -> candidate.matches("\\d+"))
                    .map(Integer::valueOf)
                    .filter(candidate -> candidate > 0)
                    .sorted()
                    .toList();
                if (!supported.isEmpty()) {
                    return supported.stream()
                        .filter(candidate -> candidate >= requested)
                        .findFirst()
                        .orElse(supported.get(supported.size() - 1));
                }
            }
        }
        return Math.max(1, (int) Math.ceil(requested));
    }

    private double decimalOption(Map<String, Object> options, String key, double fallback) {
        Object value = options.get(key);
        if (value instanceof Number number) return number.doubleValue();
        try {
            return value == null ? fallback : Double.parseDouble(String.valueOf(value));
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }
}
