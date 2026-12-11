package com.aiscript.integration.provider;

import com.aiscript.common.api.ResultCode;
import com.aiscript.common.exception.BusinessException;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.framework.secret.SecretCipherService;
import com.aiscript.modules.system.entity.SysApiProviderConfig;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/**
 * 火山方舟（豆包）视频生成协议。
 *
 * <p>提交：POST {base}/api/v3/contents/generations/tasks，请求体为
 * {"model": "...", "content": [{"type": "text", "text": "..."}]}，返回 {"id": "cgt-..."}；
 * 查询：GET {base}/api/v3/contents/generations/tasks/{id}，成功后视频地址在 content.video_url。</p>
 */
@Component
@Order(5)
public class VolcengineVideoPollingAdapter implements AsyncProviderPollingAdapter {
    private static final String DEFAULT_BASE_URL = "https://ark.cn-beijing.volces.com/api/v3";
    private static final String TASK_PATH = "/contents/generations/tasks";
    private static final long DEFAULT_POLL_INTERVAL_MS = 5_000L;
    private static final long DEFAULT_MAX_WAIT_MS = 900_000L;
    private static final long RESULT_EXPIRES_IN_SECONDS = 86_400L;
    private static final String ADAPTER_NAME = "volcengine-video";

    private final SecretCipherService secretCipherService;
    private final HttpTransport httpTransport;

    @Autowired
    public VolcengineVideoPollingAdapter(SecretCipherService secretCipherService) {
        this(secretCipherService, defaultTransport());
    }

    VolcengineVideoPollingAdapter(SecretCipherService secretCipherService, HttpTransport httpTransport) {
        this.secretCipherService = secretCipherService;
        this.httpTransport = httpTransport;
    }

    @Override
    public boolean supports(SysApiProviderConfig provider) {
        if (provider == null || !"video".equalsIgnoreCase(provider.getProviderType())) {
            return false;
        }
        String platform = normalize(provider.getPlatform());
        if (platform.equals("volcengine") || platform.equals("volc") || platform.equals("ark")
            || platform.equals("doubao") || platform.equals("bytedance")) {
            return true;
        }
        String endpoint = provider.getEndpointUrl();
        return StringUtils.hasText(endpoint)
            && endpoint.toLowerCase(Locale.ROOT).contains("volces.com");
    }

    @Override
    public String submissionUrl(SysApiProviderConfig provider) {
        String endpoint = provider.getEndpointUrl();
        if (!StringUtils.hasText(endpoint)) {
            return DEFAULT_BASE_URL + TASK_PATH;
        }
        String normalized = endpoint.trim().replaceAll("/+$", "");
        if (normalized.contains(TASK_PATH)) {
            return normalized;
        }
        int baseIndex = normalized.indexOf("/api/v3");
        if (baseIndex >= 0) {
            // 兼容把对话/图片地址填进来的情况：统一回到 /api/v3 再拼任务路径
            return normalized.substring(0, baseIndex) + "/api/v3" + TASK_PATH;
        }
        if (normalized.contains("volces.com")) {
            return normalized + TASK_PATH;
        }
        return normalized;
    }

    @Override
    public Map<String, Object> submissionPayload(
        SysApiProviderConfig provider,
        String prompt,
        String model,
        java.util.List<String> referenceUrls
    ) {
        return submissionPayload(provider, prompt, model, referenceUrls, Map.of());
    }

    @Override
    public Map<String, Object> submissionPayload(
        SysApiProviderConfig provider,
        String prompt,
        String model,
        java.util.List<String> referenceUrls,
        Map<String, Object> options
    ) {
        Map<String, Object> payload = submissionPayload(provider, prompt, model);
        java.util.List<Map<String, Object>> content = new java.util.ArrayList<>();
        content.add(Map.of("type", "text", "text", prompt == null ? "" : prompt));
        String firstFrame = stringOption(options, "firstFrameUrl");
        String lastFrame = stringOption(options, "lastFrameUrl");
        if (StringUtils.hasText(firstFrame)) {
            content.add(mediaContent("image_url", firstFrame, "first_frame"));
        }
        if (StringUtils.hasText(lastFrame)) {
            content.add(mediaContent("image_url", lastFrame, "last_frame"));
        }
        if (referenceUrls != null) {
            for (String url : referenceUrls) {
                if (StringUtils.hasText(url) && !url.equals(firstFrame) && !url.equals(lastFrame)) {
                    content.add(mediaContent("image_url", url, "reference_image"));
                }
            }
        }
        payload.put("content", content);
        String ratio = stringOption(options, "aspectRatio");
        if (StringUtils.hasText(firstFrame) || StringUtils.hasText(lastFrame)) ratio = "adaptive";
        putIfPresent(payload, "ratio", ratio);
        putIfPresent(payload, "resolution", stringOption(options, "resolution"));
        putIfPresent(payload, "output_format", stringOption(options, "format"));
        putIfPresent(payload, "omni_reference_task_type", stringOption(options, "omniReferenceTaskType"));
        putIfPresent(payload, "service_tier", stringOption(options, "serviceTier"));
        putIfPresent(payload, "duration", numberOption(options, "durationSeconds"));
        putIfPresent(payload, "seed", numberOption(options, "seed"));
        putIfPresent(payload, "generate_audio", booleanOption(options, "generateAudio"));
        putIfPresent(payload, "watermark", booleanOption(options, "watermark"));
        putIfPresent(payload, "return_last_frame", booleanOption(options, "returnLastFrame"));
        putIfPresent(payload, "draft", booleanOption(options, "draft"));
        putIfPresent(payload, "execution_expires_after", numberOption(options, "executionExpiresAfter"));
        putIfPresent(payload, "priority", numberOption(options, "priority"));
        return payload;
    }

    @Override
    public Map<String, Object> submissionPayload(SysApiProviderConfig provider, String prompt, String model) {
        Map<String, Object> config = JsonUtils.toMap(provider.getConfigJson());
        Map<String, Object> payload = new LinkedHashMap<>();
        Object defaults = config.get("request_defaults");
        if (defaults instanceof Map<?, ?> values) {
            values.forEach((key, value) -> payload.put(String.valueOf(key), value));
        }
        Object configuredModel = config.get("model");
        String resolvedModel = configuredModel != null
            ? String.valueOf(configuredModel)
            : StringUtils.hasText(model) ? model : null;
        if (StringUtils.hasText(resolvedModel)) {
            payload.put("model", resolvedModel);
        }
        payload.put("content", List.of(Map.of(
            "type", "text",
            "text", prompt == null ? "" : prompt
        )));
        return payload;
    }

    @Override
    public Map<String, Object> acceptSubmission(SysApiProviderConfig provider, Map<String, Object> response) {
        String taskId = text(response.get("id"));
        if (!StringUtils.hasText(taskId)) {
            taskId = text(response.get("task_id"));
        }
        if (!StringUtils.hasText(taskId)) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "火山方舟视频任务未返回任务ID");
        }
        Map<String, Object> output = pending(provider, taskId);
        output.put("providerAdapter", ADAPTER_NAME);
        return output;
    }

    @Override
    public Map<String, Object> poll(SysApiProviderConfig provider, String taskId) {
        if (!StringUtils.hasText(taskId)) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "火山方舟视频任务ID不能为空");
        }
        HttpRequest.Builder request = HttpRequest.newBuilder()
            .uri(URI.create(statusUrl(provider, taskId)))
            .timeout(Duration.ofMillis(provider.getTimeoutMs() == null ? 30_000 : provider.getTimeoutMs()))
            .header("Content-Type", "application/json")
            .GET();
        authorize(provider, request);

        try {
            TransportResponse response = httpTransport.send(request.build());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new BusinessException(
                    ResultCode.PROVIDER_ERROR,
                    "查询火山方舟视频任务失败：HTTP " + response.statusCode()
                );
            }
            return mapStatus(provider, taskId, JsonUtils.toMap(response.body()), response.traceId());
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "查询火山方舟视频任务被中断");
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(
                ResultCode.PROVIDER_ERROR,
                "查询火山方舟视频任务失败：" + exception.getMessage()
            );
        }
    }

    private Map<String, Object> mapStatus(
        SysApiProviderConfig provider,
        String taskId,
        Map<String, Object> body,
        String traceId
    ) {
        String status = text(body.get("status")).toLowerCase(Locale.ROOT);
        if ("failed".equals(status) || "cancelled".equals(status) || "canceled".equals(status)
            || "expired".equals(status)) {
            throw new BusinessException(
                ResultCode.PROVIDER_ERROR,
                "火山方舟视频任务失败（" + status + "）" + errorDetail(body)
            );
        }
        if ("queued".equals(status) || "running".equals(status) || "pending".equals(status)
            || "in_progress".equals(status) || status.isEmpty()) {
            Map<String, Object> output = pending(provider, taskId);
            output.put("providerStatus", status.isEmpty() ? "unknown" : status);
            putIfPresent(output, "providerTraceId", traceId);
            return output;
        }
        if (!"succeeded".equals(status) && !"success".equals(status)) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR,
                "火山方舟返回未知视频任务状态：" + status);
        }

        String videoUrl = videoUrl(body);
        if (!StringUtils.hasText(videoUrl)) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "火山方舟视频任务完成但未返回视频地址");
        }
        Map<String, Object> output = new LinkedHashMap<>();
        output.put("status", "success");
        output.put("taskId", taskId);
        output.put("assetUrl", videoUrl);
        output.put("assetUrls", List.of(videoUrl));
        output.put("provider", provider.getProviderName());
        output.put("providerAdapter", ADAPTER_NAME);
        output.put("providerStatus", status);
        // 方舟返回的是临时下载地址，需要尽快转存到自有存储
        output.put("temporaryAsset", true);
        output.put("resultExpiresInSeconds", RESULT_EXPIRES_IN_SECONDS);
        putIfPresent(output, "providerTraceId", traceId);
        return output;
    }

    private String videoUrl(Map<String, Object> body) {
        Object content = body.get("content");
        if (content instanceof Map<?, ?> contentMap) {
            String url = firstText(contentMap.get("video_url"), contentMap.get("url"));
            if (StringUtils.hasText(url)) {
                return url;
            }
            Object videos = contentMap.get("videos");
            if (videos instanceof List<?> list) {
                for (Object item : list) {
                    if (item instanceof Map<?, ?> map) {
                        String nested = firstText(map.get("url"), map.get("video_url"));
                        if (StringUtils.hasText(nested)) {
                            return nested;
                        }
                    }
                }
            }
        }
        Object output = body.get("output");
        if (output instanceof Map<?, ?> outputMap) {
            String url = firstText(outputMap.get("video_url"), outputMap.get("url"));
            if (StringUtils.hasText(url)) {
                return url;
            }
        }
        return firstText(body.get("video_url"), body.get("url"));
    }

    private String errorDetail(Map<String, Object> body) {
        Object error = body.get("error");
        if (error instanceof Map<?, ?> errorMap) {
            String message = firstText(errorMap.get("message"), errorMap.get("code"));
            if (StringUtils.hasText(message)) {
                return "：" + message;
            }
        }
        String message = text(body.get("message"));
        return StringUtils.hasText(message) ? "：" + message : "";
    }

    private String statusUrl(SysApiProviderConfig provider, String taskId) {
        Object configValue = JsonUtils.toMap(provider.getConfigJson()).get("async_job");
        if (configValue instanceof Map<?, ?> configMap) {
            String template = firstText(configMap.get("status_url_template"), configMap.get("status_url"));
            if (StringUtils.hasText(template)) {
                String encoded = URLEncoder.encode(taskId, StandardCharsets.UTF_8);
                return template.replace("{taskId}", encoded).replace("{task_id}", encoded);
            }
        }
        return submissionUrl(provider) + "/" + taskId;
    }

    private Map<String, Object> pending(SysApiProviderConfig provider, String taskId) {
        Map<String, Object> asyncConfig = asyncConfig(provider);
        Map<String, Object> output = new LinkedHashMap<>();
        output.put("status", "pending");
        output.put("taskId", taskId);
        output.put("providerId", String.valueOf(provider.getId()));
        output.put("provider", provider.getProviderName());
        output.put("pollIntervalMs", number(asyncConfig, "poll_interval_ms", DEFAULT_POLL_INTERVAL_MS));
        output.put("maxWaitMs", number(asyncConfig, "max_wait_ms", DEFAULT_MAX_WAIT_MS));
        output.put("providerAdapter", ADAPTER_NAME);
        return output;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> asyncConfig(SysApiProviderConfig provider) {
        Object value = JsonUtils.toMap(provider.getConfigJson()).get("async_job");
        return value instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of();
    }

    private long number(Map<String, Object> config, String key, long fallback) {
        Object value = config.get(key);
        return value instanceof Number number ? number.longValue() : fallback;
    }

    private void authorize(SysApiProviderConfig provider, HttpRequest.Builder request) {
        if (StringUtils.hasText(provider.getApiKeyEncrypted())) {
            request.header("Authorization", "Bearer " + secretCipherService.decrypt(provider.getApiKeyEncrypted()));
        }
    }

    private String normalize(String value) {
        return value == null ? "" : value.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9]", "");
    }

    private String text(Object value) {
        return value == null ? "" : String.valueOf(value);
    }

    private String firstText(Object... values) {
        for (Object value : values) {
            String text = text(value);
            if (StringUtils.hasText(text)) {
                return text;
            }
        }
        return "";
    }

    private void putIfPresent(Map<String, Object> output, String key, String value) {
        if (StringUtils.hasText(value)) {
            output.put(key, value);
        }
    }

    private void putIfPresent(Map<String, Object> output, String key, Object value) {
        if (value != null) output.put(key, value);
    }

    private Map<String, Object> mediaContent(String type, String url, String role) {
        return Map.of(
            "type", type,
            type, Map.of("url", url.trim()),
            "role", role
        );
    }

    private String stringOption(Map<String, Object> options, String key) {
        Object value = options == null ? null : options.get(key);
        return value == null ? "" : String.valueOf(value).trim();
    }

    private Number numberOption(Map<String, Object> options, String key) {
        Object value = options == null ? null : options.get(key);
        if (value instanceof Number number) return number;
        if (value == null || !StringUtils.hasText(String.valueOf(value))) return null;
        try {
            return Integer.valueOf(String.valueOf(value).trim());
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private Boolean booleanOption(Map<String, Object> options, String key) {
        Object value = options == null ? null : options.get(key);
        if (value instanceof Boolean bool) return bool;
        if (value == null) return null;
        String normalized = String.valueOf(value).trim();
        if ("true".equalsIgnoreCase(normalized)) return true;
        if ("false".equalsIgnoreCase(normalized)) return false;
        return null;
    }

    private static HttpTransport defaultTransport() {
        HttpClient httpClient = HttpClient.newHttpClient();
        return request -> {
            HttpResponse<String> response = httpClient.send(request, HttpResponse.BodyHandlers.ofString());
            String traceId = response.headers().firstValue("x-request-id")
                .or(() -> response.headers().firstValue("x-tt-logid"))
                .orElse(null);
            return new TransportResponse(response.statusCode(), response.body(), traceId);
        };
    }

    @FunctionalInterface
    interface HttpTransport {
        TransportResponse send(HttpRequest request) throws Exception;
    }

    record TransportResponse(int statusCode, String body, String traceId) {
    }
}
