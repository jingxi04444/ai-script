package com.aiscript.modules.system.service;

import com.aiscript.common.util.JsonUtils;
import com.aiscript.framework.secret.SecretCipherService;
import com.aiscript.modules.system.dto.ModelDiscoverDTO;
import com.aiscript.modules.system.entity.SysApiProviderConfig;
import com.aiscript.modules.system.mapper.SysApiProviderConfigMapper;
import com.aiscript.modules.system.vo.DiscoveredModelVO;
import com.aiscript.modules.system.vo.ModelDiscoverResultVO;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/**
 * 按 OpenAI 兼容的 /models 约定探测提供商支持哪些模型，供后台“模型标识”下拉选择。
 * 不同厂商协议不一致，这里只做通用探测；探测失败时返回明确原因，仍可手动填写。
 */
@Service
public class ProviderModelDiscoveryService {
    private static final Pattern RESOURCE_PATH = Pattern.compile(
        "/(chat/completions|completions|responses|images/generations|images/edits|embeddings"
            + "|audio/transcriptions|audio/speech|audio/translations"
            + "|video/generations|video/submit|contents/generations/tasks)$",
        Pattern.CASE_INSENSITIVE
    );
    private static final int MAX_MODELS = 500;
    private static final Duration TIMEOUT = Duration.ofSeconds(20);

    private final SysApiProviderConfigMapper providerConfigMapper;
    private final SecretCipherService secretCipherService;
    private final HttpClient httpClient = HttpClient.newBuilder().connectTimeout(TIMEOUT).build();

    public ProviderModelDiscoveryService(
        SysApiProviderConfigMapper providerConfigMapper,
        SecretCipherService secretCipherService
    ) {
        this.providerConfigMapper = providerConfigMapper;
        this.secretCipherService = secretCipherService;
    }

    public ModelDiscoverResultVO discover(ModelDiscoverDTO dto) {
        String endpoint = dto.getEndpointUrl();
        String platform = dto.getPlatform();
        String apiKey = dto.getApiKey();

        if (dto.getProviderId() != null && (!StringUtils.hasText(endpoint) || !StringUtils.hasText(apiKey))) {
            SysApiProviderConfig provider = providerConfigMapper.selectById(dto.getProviderId());
            if (provider == null) {
                return failure("提供商不存在");
            }
            if (!StringUtils.hasText(endpoint)) endpoint = provider.getEndpointUrl();
            if (!StringUtils.hasText(platform)) platform = provider.getPlatform();
            if (!StringUtils.hasText(apiKey)) apiKey = secretCipherService.decrypt(provider.getApiKeyEncrypted());
        }

        if (!StringUtils.hasText(endpoint)) {
            return failure("请先填写接口地址，例如 https://api.openai.com/v1/chat/completions");
        }
        if (!StringUtils.hasText(apiKey)) {
            return failure("请先填写 API Key");
        }

        String modelsUrl = buildModelsUrl(endpoint, platform, apiKey);
        try {
            HttpRequest.Builder builder = HttpRequest.newBuilder()
                .uri(URI.create(modelsUrl))
                .timeout(TIMEOUT)
                .header("Accept", "application/json")
                .GET();
            if (isAnthropic(platform)) {
                builder.header("x-api-key", apiKey.trim()).header("anthropic-version", "2023-06-01");
            } else if (!isGemini(platform)) {
                builder.header("Authorization", "Bearer " + apiKey.trim());
            }

            HttpResponse<String> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                if (isVolcengine(platform, endpoint) && response.statusCode() >= 401) {
                    return failure("火山方舟（豆包）数据面不提供模型列表接口，请手动填写模型 ID"
                        + "（方舟控制台「模型广场 / 开通管理」可复制）");
                }
                return failure("厂商返回 HTTP " + response.statusCode() + "：" + summarize(response.body()));
            }
            List<DiscoveredModelVO> models = parseModels(response.body());
            if (models.isEmpty()) {
                return failure("厂商返回成功，但没有解析到模型列表；可以手动填写模型标识");
            }
            ModelDiscoverResultVO result = new ModelDiscoverResultVO();
            result.setSupported(true);
            result.setSourceUrl(maskKey(modelsUrl, apiKey));
            result.setMessage("共发现 " + models.size() + " 个模型，可直接选择");
            result.setModels(models);
            return result;
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return failure("请求被中断，请重试");
        } catch (Exception ex) {
            return failure("无法连接厂商模型列表接口：" + ex.getClass().getSimpleName()
                + (StringUtils.hasText(ex.getMessage()) ? " - " + summarize(ex.getMessage()) : ""));
        }
    }

    private String buildModelsUrl(String endpoint, String platform, String apiKey) {
        String base = endpoint.trim();
        int queryIndex = base.indexOf('?');
        if (queryIndex >= 0) {
            base = base.substring(0, queryIndex);
        }
        base = base.replaceAll("/+$", "");
        Matcher matcher = RESOURCE_PATH.matcher(base);
        if (matcher.find()) {
            base = base.substring(0, matcher.start());
        }
        if (!base.toLowerCase(Locale.ROOT).endsWith("/models")) {
            base = base + "/models";
        }
        if (isGemini(platform)) {
            String separator = base.contains("?") ? "&" : "?";
            return base + separator + "key=" + URLEncoder.encode(apiKey.trim(), StandardCharsets.UTF_8);
        }
        return base;
    }

    private List<DiscoveredModelVO> parseModels(String body) {
        Map<String, Object> payload = JsonUtils.toMap(body);
        List<?> items = payload.get("data") instanceof List<?> data
            ? data
            : payload.get("models") instanceof List<?> models ? models : List.of();
        Set<String> seen = new LinkedHashSet<>();
        List<DiscoveredModelVO> result = new ArrayList<>();
        for (Object item : items) {
            if (!(item instanceof Map<?, ?> map) || result.size() >= MAX_MODELS) {
                continue;
            }
            Object rawId = map.get("id") != null ? map.get("id") : map.get("name");
            if (rawId == null) {
                continue;
            }
            String modelKey = String.valueOf(rawId).trim();
            if (modelKey.startsWith("models/")) {
                modelKey = modelKey.substring("models/".length());
            }
            if (!StringUtils.hasText(modelKey) || !seen.add(modelKey)) {
                continue;
            }
            result.add(new DiscoveredModelVO(modelKey, guessModality(modelKey)));
        }
        result.sort((left, right) -> left.getModelKey().compareToIgnoreCase(right.getModelKey()));
        return result;
    }

    /** 厂商接口只给模型名，这里按常见命名猜测能力类型，最终由后台确认 */
    private String guessModality(String modelKey) {
        String name = modelKey.toLowerCase(Locale.ROOT);
        if (name.contains("music") || name.contains("suno") || name.contains("udio")) return "music";
        if (name.contains("tts") || name.contains("speech") || name.contains("audio")
            || name.contains("voice") || name.contains("whisper") || name.contains("asr")
            || name.contains("cosyvoice")) return "tts";
        if (name.contains("dall-e") || name.contains("dalle") || name.contains("gpt-image")
            || name.contains("seedream") || name.contains("flux") || name.contains("stable-diffusion")
            || name.contains("sdxl") || name.contains("imagen") || name.contains("image")
            || name.contains("kolors")) return "image";
        if (name.contains("sora") || name.contains("seedance") || name.contains("kling")
            || name.contains("veo") || name.contains("video") || name.contains("wan2")) return "video";
        return "llm";
    }

    private boolean isAnthropic(String platform) {
        String value = platform == null ? "" : platform.toLowerCase(Locale.ROOT);
        return value.contains("anthropic") || value.contains("claude");
    }

    private boolean isVolcengine(String platform, String endpoint) {
        String value = platform == null ? "" : platform.toLowerCase(Locale.ROOT);
        String url = endpoint == null ? "" : endpoint.toLowerCase(Locale.ROOT);
        return value.contains("volc") || value.contains("ark") || value.contains("doubao") || url.contains("volces.com");
    }

    private boolean isGemini(String platform) {
        String value = platform == null ? "" : platform.toLowerCase(Locale.ROOT);
        return value.contains("gemini") || value.contains("google");
    }

    private String maskKey(String url, String apiKey) {
        if (!StringUtils.hasText(apiKey) || !url.contains(apiKey.trim())) {
            return url;
        }
        return url.replace(apiKey.trim(), "***");
    }

    private String summarize(String text) {
        if (!StringUtils.hasText(text)) {
            return "无响应内容";
        }
        String flattened = text.replaceAll("\\s+", " ").trim();
        return flattened.length() > 300 ? flattened.substring(0, 300) + "…" : flattened;
    }

    private ModelDiscoverResultVO failure(String message) {
        ModelDiscoverResultVO result = new ModelDiscoverResultVO();
        result.setSupported(false);
        result.setMessage(message);
        result.setModels(List.of());
        return result;
    }
}
