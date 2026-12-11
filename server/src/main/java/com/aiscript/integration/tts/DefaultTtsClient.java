package com.aiscript.integration.tts;

import com.aiscript.common.exception.BusinessException;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.framework.secret.SecretCipherService;
import com.aiscript.framework.storage.StorageClient;
import com.aiscript.integration.provider.AsyncProviderJobClient;
import com.aiscript.modules.system.entity.SysApiProviderConfig;
import com.aiscript.modules.system.service.ProviderConfigService;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.util.Map;
import java.util.Locale;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

@Component
public class DefaultTtsClient implements TtsClient {
    private final ProviderConfigService providerConfigService;
    private final SecretCipherService secretCipherService;
    private final HttpClient httpClient;
    private final AsyncProviderJobClient asyncProviderJobClient;
    private final EdgeTtsLocalClient edgeTtsLocalClient;
    private final VolcengineSpeechClient volcengineSpeechClient;
    private final StorageClient storageClient;

    public DefaultTtsClient(
        ProviderConfigService providerConfigService,
        SecretCipherService secretCipherService,
        AsyncProviderJobClient asyncProviderJobClient,
        EdgeTtsLocalClient edgeTtsLocalClient,
        VolcengineSpeechClient volcengineSpeechClient,
        StorageClient storageClient
    ) {
        this.providerConfigService = providerConfigService;
        this.secretCipherService = secretCipherService;
        this.httpClient = HttpClient.newHttpClient();
        this.asyncProviderJobClient = asyncProviderJobClient;
        this.edgeTtsLocalClient = edgeTtsLocalClient;
        this.volcengineSpeechClient = volcengineSpeechClient;
        this.storageClient = storageClient;
    }

    @Override
    public String synthesize(String text, String voice) {
        return synthesize(text, voice, null);
    }

    @Override
    public String synthesize(String text, String voice, String model) {
        Map<String, Object> result = synthesizeResult(text, voice, model);
        if ("pending".equals(result.get("status"))) {
            throw new BusinessException("TTS Provider 返回异步任务，请使用工作流异步接口");
        }
        return String.valueOf(result.get("assetUrl"));
    }

    @Override
    public Map<String, Object> synthesizeResult(String text, String voice, String model) {
        return synthesizeResult(TtsSynthesisRequest.simple(text, voice, model));
    }

    @Override
    public Map<String, Object> synthesizeResult(TtsSynthesisRequest request) {
        SysApiProviderConfig provider = providerConfigService.resolveEnabled("tts", request.model());
        if (provider == null || !StringUtils.hasText(provider.getEndpointUrl())) {
            // 没有 TTS Provider 时用本地 edge-tts 兜底，保证配音节点可用
            if (edgeTtsLocalClient != null && edgeTtsLocalClient.available()) {
                String voice = request.voice() == null ? null : request.voice().speakerId();
                return edgeTtsLocalClient.synthesize(request.text(), voice);
            }
            throw new BusinessException("未配置TTS Provider");
        }
        if (volcengineSpeechClient.supports(provider)) {
            return volcengineSpeechClient.synthesize(provider, request);
        }
        String voice = request.voice() == null ? "" : request.voice().speakerId();
        HttpRequest.Builder builder = HttpRequest.newBuilder()
            .uri(URI.create(provider.getEndpointUrl()))
            .timeout(Duration.ofMillis(provider.getTimeoutMs() == null ? 30000 : provider.getTimeoutMs()))
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(JsonUtils.toJson(payload(request, provider))));
        if (StringUtils.hasText(provider.getApiKeyEncrypted())) {
            builder.header("Authorization", "Bearer " + secretCipherService.decrypt(provider.getApiKeyEncrypted()));
        }
        try {
            HttpResponse<byte[]> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofByteArray());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new BusinessException("TTS Provider调用失败：" + response.statusCode());
            }
            String contentType = response.headers().firstValue("Content-Type").orElse("").toLowerCase(Locale.ROOT);
            if (contentType.startsWith("audio/") || contentType.contains("octet-stream")) {
                return storeAudio(response.body(), request.format());
            }
            Map<String, Object> body = JsonUtils.toMap(new String(response.body(), StandardCharsets.UTF_8));
            if (asyncProviderJobClient.enabled(provider)) {
                return asyncProviderJobClient.acceptSubmission(provider, body);
            }
            Object data = body.get("data");
            if (data instanceof Map<?, ?> dataMap && dataMap.get("url") != null) {
                return Map.of("assetUrl", String.valueOf(dataMap.get("url")));
            }
            Object url = body.get("url");
            if (url == null || !StringUtils.hasText(String.valueOf(url))) {
                throw new BusinessException("TTS Provider 未返回可识别的音频地址");
            }
            return Map.of("assetUrl", String.valueOf(url));
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            throw new BusinessException("TTS Provider调用被中断");
        } catch (BusinessException ex) {
            throw ex;
        } catch (Exception ex) {
            throw new BusinessException("TTS Provider调用失败：" + ex.getMessage());
        }
    }

    private Map<String, Object> payload(TtsSynthesisRequest request, SysApiProviderConfig provider) {
        Map<String, Object> payload = new java.util.LinkedHashMap<>();
        Map<String, Object> config = JsonUtils.toMap(provider.getConfigJson());
        Object configuredModel = config.get("model");
        if (configuredModel != null) payload.put("model", configuredModel);
        else if (StringUtils.hasText(request.model())) payload.put("model", request.model());
        boolean siliconFlow = "siliconflow".equalsIgnoreCase(provider.getPlatform())
            || provider.getEndpointUrl().contains("siliconflow.cn");
        payload.put(siliconFlow ? "input" : "text", request.text() == null ? "" : request.text());
        payload.put("voice", request.voice() == null ? "" : request.voice().speakerId());
        if (siliconFlow) {
            payload.put("response_format", request.format());
            payload.put("speed", Math.max(0.25, Math.min(4, request.speed())));
        }
        return payload;
    }

    private Map<String, Object> storeAudio(byte[] audio, String requestedFormat) {
        if (audio == null || audio.length == 0) {
            throw new BusinessException("TTS Provider 返回空音频");
        }
        String format = StringUtils.hasText(requestedFormat) ? requestedFormat : "mp3";
        String objectKey = "tts/" + LocalDate.now() + "/"
            + UUID.randomUUID().toString().replace("-", "") + "." + format;
        String contentType = "wav".equalsIgnoreCase(format) ? "audio/wav"
            : "pcm".equalsIgnoreCase(format) ? "application/octet-stream" : "audio/mpeg";
        try (InputStream input = new ByteArrayInputStream(audio)) {
            storageClient.putObject(objectKey, input, audio.length, contentType);
        } catch (Exception exception) {
            throw new BusinessException("TTS 音频上传失败：" + exception.getMessage());
        }
        return Map.of(
            "status", "success",
            "assetUrl", storageClient.presignedUrl(objectKey),
            "objectKey", objectKey,
            "format", format,
            "size", audio.length
        );
    }
}
