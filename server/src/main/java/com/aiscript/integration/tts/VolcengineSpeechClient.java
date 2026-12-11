package com.aiscript.integration.tts;

import com.aiscript.common.api.ResultCode;
import com.aiscript.common.exception.BusinessException;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.framework.secret.SecretCipherService;
import com.aiscript.framework.storage.StorageClient;
import com.aiscript.modules.system.entity.SysApiProviderConfig;
import java.io.BufferedReader;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

/** Native adapter for Volcengine Doubao speech synthesis, voice cloning, and voice design. */
@Component
public class VolcengineSpeechClient {
    private static final String DEFAULT_TTS_ENDPOINT = "https://openspeech.bytedance.com/api/v3/tts/unidirectional";
    private static final String DEFAULT_CLONE_ENDPOINT = "https://openspeech.bytedance.com/api/v3/tts/voice_clone";
    private static final String DEFAULT_DESIGN_ENDPOINT = "https://openspeech.bytedance.com/api/v3/tts/voice_design";
    private static final String DEFAULT_STATUS_ENDPOINT = "https://openspeech.bytedance.com/api/v3/tts/get_voice";

    private final SecretCipherService secretCipherService;
    private final StorageClient storageClient;
    private final HttpClient httpClient = HttpClient.newHttpClient();

    public VolcengineSpeechClient(SecretCipherService secretCipherService, StorageClient storageClient) {
        this.secretCipherService = secretCipherService;
        this.storageClient = storageClient;
    }

    public boolean supports(SysApiProviderConfig provider) {
        if (provider == null) return false;
        String platform = String.valueOf(provider.getPlatform()).toLowerCase(Locale.ROOT);
        String endpoint = String.valueOf(provider.getEndpointUrl()).toLowerCase(Locale.ROOT);
        return platform.contains("doubao")
            || platform.contains("volc")
            || endpoint.contains("openspeech.bytedance.com");
    }

    public Map<String, Object> synthesize(SysApiProviderConfig provider, TtsSynthesisRequest request) {
        if (request.voice() == null || !StringUtils.hasText(request.voice().speakerId())) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "配音节点未选择音色");
        }
        if (!StringUtils.hasText(request.text())) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "台词不能为空");
        }
        Map<String, Object> providerConfig = JsonUtils.toMap(provider.getConfigJson());
        String resourceId = firstText(
            request.voice().resourceId(),
            text(providerConfig, "resource_id"),
            request.voice().isCustom() ? "seed-icl-2.0" : "seed-tts-2.0"
        );
        String requestModel = firstText(
            text(providerConfig, "request_model"),
            request.voice().model(),
            text(providerConfig, "model")
        );
        if ("seed-tts-2.0".equals(requestModel) || "seed-icl-2.0".equals(requestModel)) {
            requestModel = "seed-tts-2.0-standard";
        }

        Map<String, Object> audioParams = new LinkedHashMap<>();
        audioParams.put("format", normalizeFormat(request.format()));
        audioParams.put("sample_rate", request.sampleRate());
        audioParams.put("speech_rate", toRate(request.speed(), -50, 100));
        audioParams.put("loudness_rate", toRate(request.volume(), -50, 100));

        Map<String, Object> reqParams = new LinkedHashMap<>();
        reqParams.put("text", request.text());
        reqParams.put("speaker", request.voice().speakerId());
        reqParams.put("model", requestModel);
        reqParams.put("audio_params", audioParams);
        if (request.pitch() != 0) {
            reqParams.put("additions", Map.of("post_process", Map.of(
                "pitch", Math.max(-12, Math.min(12, request.pitch()))
            )));
        }
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("user", Map.of("uid", "ai-script"));
        payload.put("req_params", reqParams);

        String endpoint = firstText(
            text(providerConfig, "tts_endpoint"),
            provider.getEndpointUrl(),
            DEFAULT_TTS_ENDPOINT
        );
        byte[] audio = streamAudio(endpoint, provider, resourceId, payload);
        String format = normalizeFormat(request.format());
        String objectKey = "tts/" + LocalDate.now() + "/" + UUID.randomUUID().toString().replace("-", "")
            + "." + format;
        String contentType = "wav".equals(format) ? "audio/wav" : "mp3".equals(format) ? "audio/mpeg" : "application/octet-stream";
        try (InputStream input = new ByteArrayInputStream(audio)) {
            storageClient.putObject(objectKey, input, audio.length, contentType);
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.SYSTEM_ERROR, "音频上传失败：" + exception.getMessage());
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("status", "success");
        result.put("assetUrl", storageClient.presignedUrl(objectKey));
        result.put("objectKey", objectKey);
        result.put("voice", request.voice().speakerId());
        result.put("voiceName", request.voice().displayName());
        result.put("resourceId", resourceId);
        result.put("model", requestModel);
        result.put("format", format);
        result.put("sampleRate", request.sampleRate());
        result.put("size", audio.length);
        return result;
    }

    public Map<String, Object> cloneVoice(
        SysApiProviderConfig provider,
        String objectKey,
        String sampleText,
        String speakerId,
        String demoText,
        int language
    ) {
        Map<String, Object> providerConfig = JsonUtils.toMap(provider.getConfigJson());
        String resolvedSpeakerId = StringUtils.hasText(speakerId) ? speakerId.trim() : randomSpeakerId();
        byte[] source;
        try {
            HttpResponse<byte[]> sourceResponse = httpClient.send(
                HttpRequest.newBuilder(URI.create(storageClient.presignedUrl(objectKey)))
                    .timeout(Duration.ofSeconds(30))
                    .GET()
                    .build(),
                HttpResponse.BodyHandlers.ofByteArray()
            );
            if (sourceResponse.statusCode() < 200 || sourceResponse.statusCode() >= 300) {
                throw new BusinessException(ResultCode.PROVIDER_ERROR, "读取音色样本失败");
            }
            source = sourceResponse.body();
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "读取音色样本失败：" + exception.getMessage());
        }
        Map<String, Object> audio = new LinkedHashMap<>();
        audio.put("data", Base64.getEncoder().encodeToString(source));
        audio.put("format", audioFormat(objectKey));
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("speaker_id", resolvedSpeakerId);
        payload.put("audio", audio);
        if (StringUtils.hasText(sampleText)) payload.put("text", sampleText.trim());
        payload.put("language", language);
        payload.put("extra_params", Map.of(
            "demo_text", StringUtils.hasText(demoText) ? demoText.trim() : "你好，这是角色专属音色试听。",
            "enable_audio_denoise", true
        ));
        String endpoint = firstText(text(providerConfig, "clone_endpoint"), DEFAULT_CLONE_ENDPOINT);
        Map<String, Object> response = postJson(endpoint, provider, null, payload);
        response.put("speakerId", firstText(text(response, "speaker_id"), resolvedSpeakerId));
        return response;
    }

    public Map<String, Object> designVoice(
        SysApiProviderConfig provider,
        String textPrompt,
        String text,
        String speakerId,
        int language
    ) {
        Map<String, Object> providerConfig = JsonUtils.toMap(provider.getConfigJson());
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("speaker_id", StringUtils.hasText(speakerId) ? speakerId.trim() : randomSpeakerId());
        payload.put("prompt", Map.of("text_prompt", textPrompt.trim()));
        payload.put("text", text.trim());
        payload.put("language", language);
        String endpoint = firstText(text(providerConfig, "design_endpoint"), DEFAULT_DESIGN_ENDPOINT);
        Map<String, Object> response = postJson(endpoint, provider, null, payload);
        response.put("speakerId", firstText(text(response, "speaker_id"), String.valueOf(payload.get("speaker_id"))));
        return response;
    }

    public Map<String, Object> getVoice(SysApiProviderConfig provider, String speakerId) {
        Map<String, Object> providerConfig = JsonUtils.toMap(provider.getConfigJson());
        String endpoint = firstText(text(providerConfig, "voice_status_endpoint"), DEFAULT_STATUS_ENDPOINT);
        return postJson(endpoint, provider, null, Map.of("speaker_id", speakerId));
    }

    private byte[] streamAudio(
        String endpoint,
        SysApiProviderConfig provider,
        String resourceId,
        Map<String, Object> payload
    ) {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(endpoint))
            .timeout(Duration.ofMillis(provider.getTimeoutMs() == null ? 120_000 : provider.getTimeoutMs()))
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(JsonUtils.toJson(payload)));
        authorize(provider, builder, resourceId);
        try {
            HttpResponse<InputStream> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofInputStream());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                String message = new String(response.body().readAllBytes(), StandardCharsets.UTF_8);
                throw new BusinessException(ResultCode.PROVIDER_ERROR,
                    "火山语音合成失败：" + response.statusCode() + (message.isBlank() ? "" : " " + message));
            }
            ByteArrayOutputStream audio = new ByteArrayOutputStream();
            try (BufferedReader reader = new BufferedReader(new InputStreamReader(response.body(), StandardCharsets.UTF_8))) {
                String line;
                while ((line = reader.readLine()) != null) {
                    String candidate = line.trim();
                    if (candidate.startsWith("data:")) candidate = candidate.substring(5).trim();
                    if (!candidate.startsWith("{")) continue;
                    Map<String, Object> item = JsonUtils.toMap(candidate);
                    int code = Integer.parseInt(String.valueOf(item.getOrDefault("code", 0)));
                    if (code != 0 && code != 20_000_000) {
                        throw new BusinessException(ResultCode.PROVIDER_ERROR,
                            "火山语音合成失败：" + item.getOrDefault("message", code));
                    }
                    Object chunk = item.get("data");
                    if (chunk instanceof String encoded && StringUtils.hasText(encoded)) {
                        audio.write(Base64.getDecoder().decode(encoded));
                    }
                }
            }
            if (audio.size() == 0) {
                throw new BusinessException(ResultCode.PROVIDER_ERROR, "火山语音合成未返回音频数据");
            }
            return audio.toByteArray();
        } catch (BusinessException exception) {
            throw exception;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "火山语音合成被中断");
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "火山语音合成失败：" + exception.getMessage());
        }
    }

    private Map<String, Object> postJson(
        String endpoint,
        SysApiProviderConfig provider,
        String resourceId,
        Map<String, Object> payload
    ) {
        HttpRequest.Builder builder = HttpRequest.newBuilder(URI.create(endpoint))
            .timeout(Duration.ofMillis(provider.getTimeoutMs() == null ? 120_000 : provider.getTimeoutMs()))
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(JsonUtils.toJson(payload)));
        authorize(provider, builder, resourceId);
        try {
            HttpResponse<String> response = httpClient.send(builder.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new BusinessException(ResultCode.PROVIDER_ERROR,
                    "火山语音能力调用失败：" + response.statusCode() + " " + response.body());
            }
            return JsonUtils.toMap(response.body());
        } catch (BusinessException exception) {
            throw exception;
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "火山语音能力调用被中断");
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "火山语音能力调用失败：" + exception.getMessage());
        }
    }

    private void authorize(SysApiProviderConfig provider, HttpRequest.Builder builder, String resourceId) {
        Map<String, Object> config = JsonUtils.toMap(provider.getConfigJson());
        String apiKey = StringUtils.hasText(provider.getApiKeyEncrypted())
            ? secretCipherService.decrypt(provider.getApiKeyEncrypted())
            : text(config, "api_key");
        String appId = text(config, "app_id");
        String accessKey = text(config, "access_key");
        if (StringUtils.hasText(apiKey)) {
            builder.header("X-Api-Key", apiKey);
        } else if (StringUtils.hasText(appId) && StringUtils.hasText(accessKey)) {
            builder.header("X-Api-App-Id", appId);
            builder.header("X-Api-Access-Key", accessKey);
        } else {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "火山语音 Provider 未配置 API Key");
        }
        if (StringUtils.hasText(resourceId)) builder.header("X-Api-Resource-Id", resourceId);
        builder.header("X-Api-Request-Id", UUID.randomUUID().toString());
        if (Boolean.TRUE.equals(config.get("return_usage"))) {
            builder.header("X-Control-Require-Usage-Tokens-Return", "text_words");
        }
    }

    private static String normalizeFormat(String value) {
        String format = value == null ? "mp3" : value.toLowerCase(Locale.ROOT);
        return List.of("mp3", "ogg_opus", "pcm", "wav").contains(format) ? format : "mp3";
    }

    private static int toRate(double multiplier, int min, int max) {
        return Math.max(min, Math.min(max, (int) Math.round((multiplier - 1) * 100)));
    }

    private static String audioFormat(String objectKey) {
        String lower = String.valueOf(objectKey).toLowerCase(Locale.ROOT);
        if (lower.endsWith(".wav")) return "wav";
        if (lower.endsWith(".ogg")) return "ogg";
        if (lower.endsWith(".m4a")) return "m4a";
        if (lower.endsWith(".aac")) return "aac";
        if (lower.endsWith(".pcm")) return "pcm";
        return "mp3";
    }

    private static String randomSpeakerId() {
        return "S_" + UUID.randomUUID().toString().replace("-", "").toUpperCase(Locale.ROOT);
    }

    private static String firstText(String... values) {
        for (String value : values) if (StringUtils.hasText(value)) return value.trim();
        return "";
    }

    private static String text(Map<String, Object> values, String key) {
        Object value = values == null ? null : values.get(key);
        return value == null ? "" : String.valueOf(value);
    }
}
