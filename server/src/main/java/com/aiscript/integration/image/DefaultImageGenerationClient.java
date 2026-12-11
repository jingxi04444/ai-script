package com.aiscript.integration.image;

import com.aiscript.common.api.ResultCode;
import com.aiscript.common.exception.BusinessException;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.framework.secret.SecretCipherService;
import com.aiscript.framework.storage.StorageProperties;
import com.aiscript.integration.provider.AsyncProviderJobClient;
import com.aiscript.integration.provider.ModelParamsApplier;
import com.aiscript.modules.system.entity.SysApiProviderConfig;
import com.aiscript.modules.system.service.ProviderConfigService;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

@Component
public class DefaultImageGenerationClient implements ImageGenerationClient {
    private final ProviderConfigService providerConfigService;
    private final SecretCipherService secretCipherService;
    private final HttpClient httpClient = HttpClient.newHttpClient();
    private final AsyncProviderJobClient asyncProviderJobClient;
    private final StorageProperties storageProperties;

    public DefaultImageGenerationClient(
        ProviderConfigService providerConfigService,
        SecretCipherService secretCipherService,
        AsyncProviderJobClient asyncProviderJobClient,
        StorageProperties storageProperties
    ) {
        this.providerConfigService = providerConfigService;
        this.secretCipherService = secretCipherService;
        this.asyncProviderJobClient = asyncProviderJobClient;
        this.storageProperties = storageProperties;
    }

    @Override
    public Map<String, Object> generate(String prompt, List<String> referenceUrls, Map<String, Object> options) {
        String requestedModel = stringOption(options, "model");
        SysApiProviderConfig provider = providerConfigService.resolveEnabled("image", requestedModel);
        if (provider == null) provider = providerConfigService.resolveEnabled("vision", requestedModel);
        if (provider == null || !StringUtils.hasText(provider.getEndpointUrl())) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "未配置图片生成 Provider（image/vision）");
        }
        Map<String, Object> providerConfig = JsonUtils.toMap(provider.getConfigJson());
        Map<String, Object> payload = new LinkedHashMap<>();
        Object defaults = providerConfig.get("request_defaults");
        if (defaults instanceof Map<?, ?> values) {
            values.forEach((key, value) -> payload.put(String.valueOf(key), value));
        }
        payload.put("model", providerConfig.getOrDefault(
            "model", StringUtils.hasText(requestedModel) ? requestedModel : "gpt-image-1"
        ));
        payload.put("prompt", prompt == null ? "" : prompt);
        payload.put("n", numberOption(options, "count", numberOption(options, "batchSize", 1)));
        String size = stringOption(options, "size");
        if (!StringUtils.hasText(size)) size = stringOption(options, "resolution");
        if (StringUtils.hasText(size)) payload.put("size", size);
        // 后台为该模型配置的参数：作为字段下发，或写进提示词；画布改过的值优先
        ModelParamsApplier.apply(payload, providerConfig, options);
        applyAspectRatio(payload, provider, options);
        applyReferenceImages(payload, provider, providerReferenceUrls(referenceUrls));
        Object providerParams = options == null ? null : options.get("providerParams");
        if (providerParams instanceof Map<?, ?> values) {
            values.forEach((key, value) -> payload.put(String.valueOf(key), value));
        }

        HttpRequest.Builder request = HttpRequest.newBuilder()
            .uri(URI.create(provider.getEndpointUrl()))
            .timeout(Duration.ofMillis(provider.getTimeoutMs() == null ? 120_000 : provider.getTimeoutMs()))
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(JsonUtils.toJson(payload)));
        if (StringUtils.hasText(provider.getApiKeyEncrypted())) {
            request.header("Authorization", "Bearer " + secretCipherService.decrypt(provider.getApiKeyEncrypted()));
        }
        try {
            HttpResponse<String> response = httpClient.send(request.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                String detail = response.body() == null ? "" : response.body().trim();
                if (detail.length() > 1200) detail = detail.substring(0, 1200);
                throw new BusinessException(
                    ResultCode.PROVIDER_ERROR,
                    "图片 Provider 调用失败：" + response.statusCode()
                        + (StringUtils.hasText(detail) ? " · " + detail : "")
                );
            }
            Map<String, Object> body = JsonUtils.toMap(response.body());
            if (asyncProviderJobClient.enabled(provider)) {
                return asyncProviderJobClient.acceptSubmission(provider, body);
            }
            List<String> urls = extractUrls(body);
            if (urls.isEmpty()) {
                throw new BusinessException(ResultCode.PROVIDER_ERROR, "图片 Provider 未返回可识别的图片地址");
            }
            return Map.of(
                "assetUrl", urls.get(0),
                "assetUrls", urls,
                "count", urls.size(),
                "provider", provider.getProviderName(),
                "model", String.valueOf(payload.get("model"))
            );
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "图片 Provider 调用被中断");
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "图片 Provider 调用失败：" + exception.getMessage());
        }
    }

    private List<String> extractUrls(Map<String, Object> body) {
        List<String> urls = new ArrayList<>();
        collectUrls(body.get("data"), urls);
        collectUrls(body.get("output"), urls);
        collectUrls(body.get("urls"), urls);
        collectUrls(body.get("url"), urls);
        return urls;
    }

    private void collectUrls(Object value, List<String> urls) {
        if (value instanceof String text && StringUtils.hasText(text)) {
            urls.add(text);
        } else if (value instanceof List<?> list) {
            list.forEach(item -> collectUrls(item, urls));
        } else if (value instanceof Map<?, ?> map) {
            Object url = map.get("url");
            if (url != null) collectUrls(url, urls);
            Object imageUrl = map.get("image_url");
            if (imageUrl != null) collectUrls(imageUrl, urls);
            Object base64 = map.get("b64_json");
            if (base64 != null) urls.add("data:image/png;base64," + base64);
        }
    }

    private int numberOption(Map<String, Object> options, String key, int fallback) {
        Object value = options == null ? null : options.get(key);
        return value instanceof Number number ? Math.max(1, number.intValue()) : fallback;
    }

    private String stringOption(Map<String, Object> options, String key) {
        Object value = options == null ? null : options.get(key);
        return value == null ? null : String.valueOf(value);
    }

    static void applyReferenceImages(
        Map<String, Object> payload,
        SysApiProviderConfig provider,
        List<String> referenceUrls
    ) {
        if (referenceUrls == null || referenceUrls.isEmpty()) return;
        if (isVolcengineImageProvider(provider)) {
            payload.put("image", referenceUrls.size() == 1 ? referenceUrls.get(0) : referenceUrls);
        } else {
            payload.put("reference_images", referenceUrls);
        }
    }

    static void applyAspectRatio(
        Map<String, Object> payload,
        SysApiProviderConfig provider,
        Map<String, Object> options
    ) {
        if (!isVolcengineImageProvider(provider) || payload.containsKey("aspect_ratio")) return;
        Object value = options == null ? null : options.get("aspectRatio");
        if (value != null && StringUtils.hasText(String.valueOf(value))) {
            payload.put("aspect_ratio", String.valueOf(value).trim());
        }
    }

    private List<String> providerReferenceUrls(List<String> referenceUrls) {
        if (referenceUrls == null || referenceUrls.isEmpty()) return List.of();
        return referenceUrls.stream().map(this::providerReferenceUrl).toList();
    }

    String providerReferenceUrl(String url) {
        if (!StringUtils.hasText(url) || !"local".equalsIgnoreCase(storageProperties.getProvider())) {
            return url;
        }
        String publicBase = String.valueOf(storageProperties.getPublicBaseUrl() == null
            ? ""
            : storageProperties.getPublicBaseUrl()).replaceAll("/+$", "");
        Path file;
        if (StringUtils.hasText(publicBase) && url.startsWith(publicBase + "/")) {
            String relative = url.substring(publicBase.length() + 1);
            file = resolveLocalFile(Path.of(storageProperties.getLocalPath()), relative, "上传的参考图文件不存在：");
        } else if (url.startsWith("/uploads/")) {
            String relative = url.substring("/uploads/".length());
            file = resolveLocalFile(Path.of(storageProperties.getLocalPath()), relative, "上传的参考图文件不存在：");
        } else if (url.startsWith("/creative-library/") || url.startsWith("/assets/")) {
            String relative = url.substring(1);
            file = resolveLocalFile(Path.of(storageProperties.getFrontendPublicPath()), relative, "内置参考图文件不存在：");
        } else {
            return url;
        }
        return inlineImage(file);
    }

    private Path resolveLocalFile(Path configuredRoot, String relative, String missingMessage) {
        try {
            Path root = configuredRoot.toAbsolutePath().normalize();
            Path file = root.resolve(relative).normalize();
            if (!file.startsWith(root) || !Files.isRegularFile(file)) {
                throw new BusinessException(ResultCode.PROVIDER_ERROR, missingMessage + relative);
            }
            return file;
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, missingMessage + relative);
        }
    }

    private String inlineImage(Path file) {
        try {
            if (Files.size(file) > 20L * 1024 * 1024) {
                throw new BusinessException(ResultCode.PROVIDER_ERROR, "上传的参考图超过 20MB");
            }
            String contentType = Files.probeContentType(file);
            if (!StringUtils.hasText(contentType)) contentType = "image/png";
            return "data:" + contentType + ";base64," + Base64.getEncoder().encodeToString(Files.readAllBytes(file));
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "读取参考图失败：" + exception.getMessage());
        }
    }

    private static boolean isVolcengineImageProvider(SysApiProviderConfig provider) {
        String platform = provider.getPlatform() == null ? "" : provider.getPlatform().trim().toLowerCase();
        String endpoint = provider.getEndpointUrl() == null ? "" : provider.getEndpointUrl().toLowerCase();
        return java.util.Set.of("doubao", "volcengine", "volc", "ark", "bytedance").contains(platform)
            || endpoint.contains("volces.com");
    }

}
