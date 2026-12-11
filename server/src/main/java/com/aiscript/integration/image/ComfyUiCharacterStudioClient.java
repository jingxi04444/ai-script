package com.aiscript.integration.image;

import com.aiscript.common.api.ResultCode;
import com.aiscript.common.exception.BusinessException;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.framework.secret.SecretCipherService;
import com.aiscript.framework.storage.StorageClient;
import com.aiscript.framework.storage.StorageProperties;
import com.aiscript.modules.characterstudio.dto.CharacterStudioRenderDTO;
import com.aiscript.modules.system.entity.SysApiProviderConfig;
import com.aiscript.modules.system.service.ProviderConfigService;
import java.io.ByteArrayInputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

@Component
public class ComfyUiCharacterStudioClient {
    private static final String DEFAULT_NEGATIVE_PROMPT =
        "身份变化，换脸，多余人物，错误手指，扭曲肢体，品牌文字，水印，低清晰度";
    private final ProviderConfigService providerConfigService;
    private final SecretCipherService secretCipherService;
    private final StorageClient storageClient;
    private final StorageProperties storageProperties;
    private final HttpClient httpClient = HttpClient.newHttpClient();

    public ComfyUiCharacterStudioClient(
        ProviderConfigService providerConfigService,
        SecretCipherService secretCipherService,
        StorageClient storageClient,
        StorageProperties storageProperties
    ) {
        this.providerConfigService = providerConfigService;
        this.secretCipherService = secretCipherService;
        this.storageClient = storageClient;
        this.storageProperties = storageProperties;
    }

    public boolean supports(String requestedModel) {
        return resolveProvider(requestedModel) != null;
    }

    public Map<String, Object> submit(
        CharacterStudioRenderDTO dto,
        String prompt,
        Map<String, Object> options
    ) {
        SysApiProviderConfig provider = resolveProvider(dto.model);
        if (provider == null) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "未找到可用的 ComfyUI Provider");
        }
        Map<String, Object> config = JsonUtils.toMap(provider.getConfigJson());
        Object workflowValue = config.get("workflow");
        if (!(workflowValue instanceof Map<?, ?>)) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "ComfyUI Provider 缺少 workflow API JSON");
        }
        String baseImage = firstText(dto.baseImageUrl, firstReference(dto.referenceUrls));
        if (!StringUtils.hasText(baseImage)) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "ComfyUI 修图需要人物参考图");
        }

        Map<String, String> placeholders = new LinkedHashMap<>();
        placeholders.put("image", uploadImage(provider, baseImage, "character"));
        if (StringUtils.hasText(dto.garmentImageUrl)) {
            placeholders.put("garment_image", uploadImage(provider, dto.garmentImageUrl, "garment"));
        }
        if (StringUtils.hasText(dto.maskImageUrl)) {
            placeholders.put("mask_image", uploadImage(provider, dto.maskImageUrl, "mask"));
        }
        String workflowJson = JsonUtils.toJson(workflowValue);
        if (workflowJson.contains("{{garment_image}}") && !placeholders.containsKey("garment_image")) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "当前换装工作流需要服装参考图");
        }
        if (workflowJson.contains("{{mask_image}}") && !placeholders.containsKey("mask_image")) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "当前修图工作流需要人物遮罩区域");
        }
        placeholders.put("prompt", prompt == null ? "" : prompt);
        placeholders.put("negative_prompt", stringValue(config.get("negative_prompt"), DEFAULT_NEGATIVE_PROMPT));
        placeholders.put("seed", String.valueOf(numberValue(config.get("seed"), System.currentTimeMillis() % 1_000_000_000)));
        placeholders.put("mode", StringUtils.hasText(dto.mode) ? dto.mode : "styling");
        placeholders.put("aspect_ratio", stringValue(options.get("aspectRatio"), "9:16"));

        @SuppressWarnings("unchecked")
        Map<String, Object> workflow = (Map<String, Object>) replacePlaceholders(workflowValue, placeholders);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("prompt", workflow);
        body.put("client_id", UUID.randomUUID().toString());
        Map<String, Object> response = sendJson(provider, "POST", "/prompt", body, Map.of());
        String promptId = stringValue(response.get("prompt_id"), "");
        if (!StringUtils.hasText(promptId)) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "ComfyUI 未返回 prompt_id");
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("status", "pending");
        result.put("progress", 8);
        result.put("providerId", String.valueOf(provider.getId()));
        result.put("provider", provider.getProviderName());
        result.put("model", dto.model);
        result.put("taskId", promptId);
        result.put("pollIntervalMs", numberValue(config.get("poll_interval_ms"), 1500));
        result.put("maxWaitMs", numberValue(config.get("max_wait_ms"), 300_000));
        return result;
    }

    public Map<String, Object> poll(SysApiProviderConfig provider, String promptId) {
        Map<String, Object> config = JsonUtils.toMap(provider.getConfigJson());
        Map<String, Object> history = sendJson(provider, "GET", "/history/" + encodePath(promptId), null, Map.of());
        Object entryValue = history.get(promptId);
        if (!(entryValue instanceof Map<?, ?> entry)) {
            return status("pending", 35, "ComfyUI 正在执行工作流");
        }
        Object statusValue = entry.get("status");
        if (statusValue instanceof Map<?, ?> status && "error".equalsIgnoreCase(String.valueOf(status.get("status_str")))) {
            return status("failed", 100, "ComfyUI 工作流执行失败");
        }
        Map<String, String> image = firstOutputImage(entry.get("outputs"));
        if (image == null) {
            return status("pending", 72, "ComfyUI 正在整理生成结果");
        }

        String viewUrl = "/view?filename=" + encodeQuery(image.getOrDefault("filename", ""))
            + "&subfolder=" + encodeQuery(image.getOrDefault("subfolder", ""))
            + "&type=" + encodeQuery(image.getOrDefault("type", "output"));
        byte[] bytes = requestBytes(provider, "GET", viewUrl);
        String extension = extension(image.getOrDefault("filename", "result.png"));
        String objectKey = "character-studio/comfyui/" + LocalDate.now() + "/" + UUID.randomUUID() + extension;
        String contentType = "jpg".equalsIgnoreCase(extension.substring(1)) ? "image/jpeg" : "image/png";
        storageClient.putObject(objectKey, new ByteArrayInputStream(bytes), bytes.length, contentType);
        String assetUrl = storageClient.presignedUrl(objectKey);

        Map<String, Object> result = status("success", 100, "角色图片已生成");
        result.put("assetUrl", assetUrl);
        result.put("assetUrls", List.of(assetUrl));
        result.put("provider", provider.getProviderName());
        result.put("pollIntervalMs", numberValue(config.get("poll_interval_ms"), 1500));
        return result;
    }

    private SysApiProviderConfig resolveProvider(String requestedModel) {
        List<SysApiProviderConfig> comfyProviders = providerConfigService.listEnabled().stream()
            .filter(this::isComfyUi)
            .toList();
        if (comfyProviders.isEmpty()) return null;
        if (!StringUtils.hasText(requestedModel)) return comfyProviders.get(0);
        return comfyProviders.stream()
            .filter(provider -> requestedModel.equalsIgnoreCase(String.valueOf(
                JsonUtils.toMap(provider.getConfigJson()).get("model")
            )) || requestedModel.equalsIgnoreCase(provider.getProviderName()))
            .findFirst()
            .orElse(null);
    }

    private boolean isComfyUi(SysApiProviderConfig provider) {
        if (provider == null) return false;
        if (!"image".equalsIgnoreCase(provider.getProviderType())
            && !"vision".equalsIgnoreCase(provider.getProviderType())) {
            return false;
        }
        Map<String, Object> config = JsonUtils.toMap(provider.getConfigJson());
        return "comfyui".equalsIgnoreCase(provider.getPlatform())
            || "comfyui".equalsIgnoreCase(String.valueOf(config.get("engine")));
    }

    private String uploadImage(SysApiProviderConfig provider, String source, String fieldName) {
        byte[] bytes = loadImageBytes(source);
        String boundary = "----AiScriptComfy" + UUID.randomUUID().toString().replace("-", "");
        String filename = "aiscript-" + fieldName + "-" + UUID.randomUUID() + ".png";
        byte[] multipart = multipartBody(boundary, filename, bytes);
        String endpoint = trimEnd(provider.getEndpointUrl(), "/") + "/upload/image";
        HttpRequest.Builder request = HttpRequest.newBuilder()
            .uri(URI.create(endpoint))
            .timeout(Duration.ofMillis(timeoutMs(provider)))
            .header("Content-Type", "multipart/form-data; boundary=" + boundary)
            .POST(HttpRequest.BodyPublishers.ofByteArray(multipart));
        applyAuthorization(provider, request);
        Map<String, Object> response = send(request, provider);
        String name = stringValue(response.get("name"), "");
        if (!StringUtils.hasText(name)) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "ComfyUI 图片上传失败");
        }
        String subfolder = stringValue(response.get("subfolder"), "");
        return StringUtils.hasText(subfolder) ? subfolder + "/" + name : name;
    }

    private Map<String, Object> sendJson(
        SysApiProviderConfig provider,
        String method,
        String path,
        Object body,
        Map<String, String> headers
    ) {
        String endpoint = trimEnd(provider.getEndpointUrl(), "/") + path;
        HttpRequest.Builder request = HttpRequest.newBuilder()
            .uri(URI.create(endpoint))
            .timeout(Duration.ofMillis(timeoutMs(provider)));
        if ("POST".equals(method)) {
            request.header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(JsonUtils.toJson(body)));
        } else {
            request.GET();
        }
        headers.forEach(request::header);
        applyAuthorization(provider, request);
        return send(request, provider);
    }

    private Map<String, Object> send(HttpRequest.Builder request, SysApiProviderConfig provider) {
        try {
            HttpResponse<String> response = httpClient.send(request.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                String detail = response.body() == null ? "" : response.body().trim();
                if (detail.length() > 1200) detail = detail.substring(0, 1200);
                throw new BusinessException(
                    ResultCode.PROVIDER_ERROR,
                    "ComfyUI 调用失败：" + response.statusCode()
                        + (StringUtils.hasText(detail) ? " · " + detail : "")
                );
            }
            return JsonUtils.toMap(response.body());
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "ComfyUI 调用被中断");
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "ComfyUI 调用失败：" + exception.getMessage());
        }
    }

    private byte[] requestBytes(SysApiProviderConfig provider, String method, String path) {
        try {
            HttpRequest.Builder request = HttpRequest.newBuilder()
                .uri(URI.create(trimEnd(provider.getEndpointUrl(), "/") + path))
                .timeout(Duration.ofMillis(timeoutMs(provider)));
            if ("GET".equals(method)) request.GET();
            else request.POST(HttpRequest.BodyPublishers.noBody());
            applyAuthorization(provider, request);
            HttpResponse<byte[]> response = httpClient.send(request.build(), HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new BusinessException(ResultCode.PROVIDER_ERROR, "ComfyUI 结果下载失败：" + response.statusCode());
            }
            return response.body();
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "ComfyUI 结果下载被中断");
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "ComfyUI 结果下载失败：" + exception.getMessage());
        }
    }

    private byte[] loadImageBytes(String source) {
        try {
            if (source.startsWith("data:")) {
                int comma = source.indexOf(',');
                return Base64.getDecoder().decode(source.substring(comma + 1));
            }
            if (source.startsWith("http://") || source.startsWith("https://")) {
                if (!isTrustedImageUrl(source)) {
                    throw new BusinessException(ResultCode.PARAM_ERROR, "ComfyUI 参考图仅支持平台存储中的图片");
                }
                HttpResponse<byte[]> response = httpClient.send(
                    HttpRequest.newBuilder().uri(URI.create(source)).GET().build(),
                    HttpResponse.BodyHandlers.ofByteArray()
                );
                if (response.statusCode() < 200 || response.statusCode() >= 300) {
                    throw new BusinessException(ResultCode.PROVIDER_ERROR, "参考图下载失败：" + response.statusCode());
                }
                return response.body();
            }
            Path file;
            if (source.startsWith("/uploads/")) {
                Path root = Path.of(storageProperties.getLocalPath()).toAbsolutePath().normalize();
                file = root.resolve(source.substring("/uploads/".length())).normalize();
                if (!file.startsWith(root)) {
                    throw new BusinessException(ResultCode.PARAM_ERROR, "ComfyUI 参考图路径非法");
                }
            } else if (source.startsWith("/creative-library/") || source.startsWith("/assets/")) {
                Path root = Path.of(storageProperties.getFrontendPublicPath()).toAbsolutePath().normalize();
                file = root.resolve(source.substring(1)).normalize();
                if (!file.startsWith(root)) {
                    throw new BusinessException(ResultCode.PARAM_ERROR, "ComfyUI 参考图路径非法");
                }
            } else {
                throw new BusinessException(ResultCode.PARAM_ERROR, "无法读取 ComfyUI 参考图：" + source);
            }
            return Files.readAllBytes(file);
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "参考图读取失败：" + exception.getMessage());
        }
    }

    private byte[] multipartBody(String boundary, String filename, byte[] bytes) {
        byte[] prefix = (
            "--" + boundary + "\r\n"
                + "Content-Disposition: form-data; name=\"image\"; filename=\"" + filename + "\"\r\n"
                + "Content-Type: image/png\r\n\r\n"
        ).getBytes(StandardCharsets.UTF_8);
        byte[] suffix = ("\r\n--" + boundary + "--\r\n").getBytes(StandardCharsets.UTF_8);
        byte[] result = new byte[prefix.length + bytes.length + suffix.length];
        System.arraycopy(prefix, 0, result, 0, prefix.length);
        System.arraycopy(bytes, 0, result, prefix.length, bytes.length);
        System.arraycopy(suffix, 0, result, prefix.length + bytes.length, suffix.length);
        return result;
    }

    private boolean isTrustedImageUrl(String source) {
        try {
            URI candidate = URI.create(source);
            return trustedOrigins().stream().anyMatch(origin -> origin.getHost() != null
                && origin.getHost().equalsIgnoreCase(candidate.getHost())
                && effectivePort(origin) == effectivePort(candidate));
        } catch (Exception ignored) {
            return false;
        }
    }

    private List<URI> trustedOrigins() {
        List<URI> origins = new ArrayList<>();
        for (String value : List.of(
            storageProperties.getPublicBaseUrl() == null ? "" : storageProperties.getPublicBaseUrl(),
            storageProperties.getEndpoint() == null ? "" : storageProperties.getEndpoint()
        )) {
            if (!StringUtils.hasText(value)) continue;
            try {
                origins.add(URI.create(value));
            } catch (Exception ignored) {
                // Ignore malformed optional storage origins.
            }
        }
        return origins;
    }

    private int effectivePort(URI uri) {
        if (uri.getPort() >= 0) return uri.getPort();
        return "https".equalsIgnoreCase(uri.getScheme()) ? 443 : 80;
    }

    private Object replacePlaceholders(Object value, Map<String, String> placeholders) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            map.forEach((key, item) -> result.put(String.valueOf(key), replacePlaceholders(item, placeholders)));
            return result;
        }
        if (value instanceof List<?> list) {
            return list.stream().map(item -> replacePlaceholders(item, placeholders)).toList();
        }
        if (value instanceof String text) {
            String result = text;
            for (Map.Entry<String, String> entry : placeholders.entrySet()) {
                result = result.replace("{{" + entry.getKey() + "}}", entry.getValue());
            }
            return result;
        }
        return value;
    }

    private Map<String, String> firstOutputImage(Object outputsValue) {
        if (!(outputsValue instanceof Map<?, ?> outputs)) return null;
        for (Object nodeValue : outputs.values()) {
            if (!(nodeValue instanceof Map<?, ?> node)) continue;
            Object imagesValue = node.get("images");
            if (!(imagesValue instanceof List<?> images)) continue;
            for (Object imageValue : images) {
                if (!(imageValue instanceof Map<?, ?> image)) continue;
                Map<String, String> result = new LinkedHashMap<>();
                result.put("filename", stringValue(image.get("filename"), ""));
                result.put("subfolder", stringValue(image.get("subfolder"), ""));
                result.put("type", stringValue(image.get("type"), "output"));
                if (StringUtils.hasText(result.get("filename"))) return result;
            }
        }
        return null;
    }

    private Map<String, Object> status(String status, int progress, String message) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("status", status);
        result.put("progress", progress);
        result.put("message", message);
        return result;
    }

    private void applyAuthorization(SysApiProviderConfig provider, HttpRequest.Builder request) {
        if (StringUtils.hasText(provider.getApiKeyEncrypted())) {
            request.header("Authorization", "Bearer " + secretCipherService.decrypt(provider.getApiKeyEncrypted()));
        }
    }

    private long timeoutMs(SysApiProviderConfig provider) {
        return provider.getTimeoutMs() == null ? 120_000 : Math.max(5_000, provider.getTimeoutMs());
    }

    private String firstReference(List<String> references) {
        if (references == null) return "";
        return references.stream().filter(StringUtils::hasText).findFirst().orElse("");
    }

    private String firstText(String first, String fallback) {
        return StringUtils.hasText(first) ? first : fallback;
    }

    private String stringValue(Object value, String fallback) {
        return value == null || !StringUtils.hasText(String.valueOf(value)) ? fallback : String.valueOf(value);
    }

    private long numberValue(Object value, long fallback) {
        if (value instanceof Number number) return number.longValue();
        try {
            return Long.parseLong(String.valueOf(value));
        } catch (Exception ignored) {
            return fallback;
        }
    }

    private String encodePath(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private String encodeQuery(String value) {
        return URLEncoder.encode(value == null ? "" : value, StandardCharsets.UTF_8);
    }

    private String extension(String filename) {
        int dot = filename == null ? -1 : filename.lastIndexOf('.');
        if (dot < 0) return ".png";
        String extension = filename.substring(dot).toLowerCase();
        return List.of(".png", ".jpg", ".jpeg", ".webp").contains(extension) ? extension : ".png";
    }

    private String trimEnd(String value, String suffix) {
        String result = value == null ? "" : value.trim();
        while (result.endsWith(suffix)) result = result.substring(0, result.length() - suffix.length());
        return result;
    }
}
