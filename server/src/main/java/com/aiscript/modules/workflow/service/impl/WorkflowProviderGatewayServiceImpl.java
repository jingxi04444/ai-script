package com.aiscript.modules.workflow.service.impl;

import com.aiscript.common.api.ResultCode;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.common.exception.BusinessException;
import com.aiscript.integration.audio.MusicGenerationClient;
import com.aiscript.integration.image.ImageGenerationClient;
import com.aiscript.integration.llm.LlmClient;
import com.aiscript.integration.provider.AsyncProviderJobClient;
import com.aiscript.integration.tts.TtsClient;
import com.aiscript.integration.tts.TtsSynthesisRequest;
import com.aiscript.integration.tts.VoiceProfile;
import com.aiscript.integration.video.VideoAssemblyClient;
import com.aiscript.integration.video.VideoGenerationClient;
import com.aiscript.modules.workflow.dto.WorkflowProviderExecuteDTO;
import com.aiscript.modules.workflow.dto.WorkflowProviderPollDTO;
import com.aiscript.modules.system.entity.SysApiProviderConfig;
import com.aiscript.modules.system.service.ProviderConfigService;
import com.aiscript.modules.workflow.service.WorkflowProviderGatewayService;
import com.aiscript.modules.workflow.vo.WorkflowProviderExecuteVO;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

@Service
public class WorkflowProviderGatewayServiceImpl implements WorkflowProviderGatewayService {
    @Autowired(required = false)
    private JdbcTemplate jdbcTemplate;

    private static final Set<String> TEXT_KINDS = Set.of(
        "text", "scriptGenerator", "prompt", "categorySkill", "storyboard"
    );
    private final LlmClient llmClient;
    private final MusicGenerationClient musicGenerationClient;
    private final ImageGenerationClient imageGenerationClient;
    private final VideoGenerationClient videoGenerationClient;
    private final VideoAssemblyClient videoAssemblyClient;
    private final TtsClient ttsClient;
    private final ProviderConfigService providerConfigService;
    private final AsyncProviderJobClient asyncProviderJobClient;
    private final Map<String, Double> pendingVideoDurations = new ConcurrentHashMap<>();

    public WorkflowProviderGatewayServiceImpl(
        LlmClient llmClient,
        MusicGenerationClient musicGenerationClient,
        ImageGenerationClient imageGenerationClient,
        VideoGenerationClient videoGenerationClient,
        VideoAssemblyClient videoAssemblyClient,
        TtsClient ttsClient,
        ProviderConfigService providerConfigService,
        AsyncProviderJobClient asyncProviderJobClient
    ) {
        this.llmClient = llmClient;
        this.musicGenerationClient = musicGenerationClient;
        this.imageGenerationClient = imageGenerationClient;
        this.videoGenerationClient = videoGenerationClient;
        this.videoAssemblyClient = videoAssemblyClient;
        this.ttsClient = ttsClient;
        this.providerConfigService = providerConfigService;
        this.asyncProviderJobClient = asyncProviderJobClient;
    }

    @Override
    public WorkflowProviderExecuteVO execute(WorkflowProviderExecuteDTO dto) {
        String kind = dto.getNodeKind();
        Map<String, Object> config = dto.getConfig() == null ? Map.of() : dto.getConfig();
        Map<String, Object> inputs = dto.getInputs() == null ? Map.of() : dto.getInputs();
        if (TEXT_KINDS.contains(kind)) {
            String content = llmClient.chat(
                text(config, "systemPrompt"),
                prompt(config, inputs),
                text(config, "model")
            );
            return result(kind, Map.of("text", content));
        }
        if ("image".equals(kind)) {
            return result(kind, imageGenerationClient.generate(prompt(config, inputs), imageAssetUrls(config, inputs), config));
        }
        if ("video".equals(kind)) {
            Map<String, Object> videoConfig = new LinkedHashMap<>(config);
            enrichVideoFrameUrls(videoConfig, inputs);
            Map<String, Object> output = videoGenerationClient.generateVideoResult(
                prompt(config, inputs), text(config, "model"), videoConfig
            );
            String taskId = text(output, "taskId");
            double targetDuration = decimal(videoConfig,
                "targetDurationSeconds",
                decimal(videoConfig, "durationSeconds", 0)
            );
            if ("pending".equals(text(output, "status")) && StringUtils.hasText(taskId)) {
                if (targetDuration > 0) pendingVideoDurations.put(taskId, targetDuration);
            } else if ("success".equals(text(output, "status")) || StringUtils.hasText(text(output, "assetUrl"))) {
                output = applyVideoDuration(output, targetDuration);
            }
            return result(kind, output);
        }
        if ("audio".equals(kind) && "music".equalsIgnoreCase(text(config, "audioMode"))) {
            Map<String, Object> output = new LinkedHashMap<>(musicGenerationClient.generate(prompt(config, inputs), config));
            output.put("audioMode", "music");
            return result(kind, output);
        }
        if ("voice".equals(kind) || "audio".equals(kind)) {
            VoiceProfile profile = VoiceProfile.from(config.get("voiceProfile"));
            if (profile == null) profile = VoiceProfile.from(config.get("voice"));
            if (profile == null) {
                // 没有直接配 voice 时，从关联角色的音色取
                String characterId = text(config, "characterResourceId");
                if (!org.springframework.util.StringUtils.hasText(characterId)) {
                    characterId = text(config, "characterId");
                }
                if (org.springframework.util.StringUtils.hasText(characterId) && jdbcTemplate != null) {
                    try {
                        String characterConfig = jdbcTemplate.queryForObject(
                            "SELECT config_json FROM sys_creative_resource WHERE id = ?",
                            String.class, Long.valueOf(characterId));
                        Map<String, Object> characterValues = JsonUtils.toMap(characterConfig);
                        profile = VoiceProfile.from(characterValues.get("voiceProfile"));
                        if (profile == null) profile = VoiceProfile.from(characterValues.get("voice"));
                    } catch (RuntimeException ignored) {
                        profile = null;
                    }
                }
            }
            if (profile == null) {
                throw new BusinessException(ResultCode.PARAM_ERROR, "请先为配音节点选择音色，或在角色库为关联角色配置音色");
            }
            TtsSynthesisRequest request = new TtsSynthesisRequest(
                prompt(config, inputs),
                profile,
                text(config, "model"),
                decimal(config, "speed", 1),
                integer(config, "pitch", 0),
                decimal(config, "volume", 1),
                firstText(text(config, "audioFormat"), "mp3"),
                sampleRate(config.get("audioSampleRate"))
            );
            Map<String, Object> output = ttsClient.synthesizeResult(request);
            Map<String, Object> enriched = new LinkedHashMap<>(output);
            enriched.put("voice", profile.speakerId());
            enriched.put("voiceName", profile.displayName());
            enriched.put("audioMode", "voice");
            return result(kind, enriched);
        }
        if ("music".equals(kind)) {
            return result(kind, musicGenerationClient.generate(prompt(config, inputs), config));
        }
        if ("editor".equals(kind) || "export".equals(kind)) {
            Map<String, Object> editorConfig = new LinkedHashMap<>(config);
            enrichEditorAudioUrls(editorConfig, inputs);
            return result(kind, videoAssemblyClient.assemble(videoAssetUrls(inputs), editorConfig));
        }
        throw new BusinessException(ResultCode.BUSINESS_ERROR, "节点类型暂未配置真实模型适配器：" + kind);
    }

    @Override
    public WorkflowProviderExecuteVO poll(WorkflowProviderPollDTO dto) {
        Integer providerId;
        try {
            providerId = Integer.valueOf(dto.getProviderId());
        } catch (NumberFormatException exception) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "Provider ID 格式不正确");
        }
        SysApiProviderConfig provider = providerConfigService.getEnabled(providerId);
        if (provider == null) {
            throw new BusinessException(ResultCode.NOT_FOUND, "异步 Provider 不存在或已停用");
        }
        Map<String, Object> output = asyncProviderJobClient.poll(provider, dto.getTaskId());
        String status = text(output, "status");
        boolean finished = "success".equals(status)
            || "failed".equals(status)
            || "canceled".equals(status)
            || "cancelled".equals(status)
            || StringUtils.hasText(text(output, "assetUrl"));
        Double targetDuration = finished ? pendingVideoDurations.remove(dto.getTaskId()) : pendingVideoDurations.get(dto.getTaskId());
        if (targetDuration != null && (
            "success".equals(status) || StringUtils.hasText(text(output, "assetUrl"))
        )) {
            output = applyVideoDuration(output, targetDuration);
        }
        return result(provider.getProviderType(), output);
    }

    private WorkflowProviderExecuteVO result(String kind, Map<String, Object> output) {
        Map<String, Object> enriched = new LinkedHashMap<>(output);
        enriched.put("kind", kind);
        return new WorkflowProviderExecuteVO(kind, enriched);
    }

    private Map<String, Object> applyVideoDuration(Map<String, Object> output, double targetDuration) {
        if (targetDuration <= 0 || !StringUtils.hasText(text(output, "assetUrl"))) return output;
        Map<String, Object> normalized = new LinkedHashMap<>(output);
        String trimmed = videoAssemblyClient.trimVideo(text(output, "assetUrl"), targetDuration);
        normalized.put("assetUrl", trimmed);
        normalized.put("assetUrls", List.of(trimmed));
        normalized.put("durationSeconds", targetDuration);
        normalized.put("durationTrimmed", !trimmed.equals(text(output, "assetUrl")));
        return normalized;
    }

    private String prompt(Map<String, Object> config, Map<String, Object> inputs) {
        String direct = text(config, "prompt");
        if (!StringUtils.hasText(direct)) direct = text(config, "content");
        String cameraMove = text(config, "cameraMove");
        if (StringUtils.hasText(cameraMove)) {
            direct = StringUtils.hasText(direct) ? direct + "\n\n运镜要求：" + cameraMove : "运镜要求：" + cameraMove;
        }
        String upstream = upstreamText(inputs);
        if (!StringUtils.hasText(direct)) return upstream;
        return StringUtils.hasText(upstream) ? direct + "\n\n上游工作流资料：\n" + upstream : direct;
    }

    private String upstreamText(Map<String, Object> inputs) {
        Object upstream = inputs.get("upstream");
        if (!(upstream instanceof Map<?, ?> map)) return "";
        List<String> values = new ArrayList<>();
        map.values().forEach(value -> {
            if (value instanceof Map<?, ?> output) {
                Object outputText = output.get("text");
                if (outputText != null) values.add(String.valueOf(outputText));
                Object resource = output.get("resource");
                if (resource != null) values.add(String.valueOf(resource));
            }
        });
        return String.join("\n", values);
    }

    private List<String> assetUrls(Map<String, Object> inputs) {
        List<String> urls = new ArrayList<>();
        Object upstream = inputs.get("upstream");
        if (upstream instanceof Map<?, ?> map) {
            map.values().forEach(value -> collectAssetUrls(value, urls));
        }
        return urls.stream().distinct().toList();
    }

    private List<String> imageAssetUrls(Map<String, Object> config, Map<String, Object> inputs) {
        List<String> urls = new ArrayList<>();
        collectDirectImageUrls(config.get("referenceUrls"), urls);
        collectDirectImageUrls(config.get("uploadedReferences"), urls);
        collectDirectImageUrls(config.get("assetUrl"), urls);
        urls.addAll(assetUrls(inputs));
        return urls.stream()
            .filter(StringUtils::hasText)
            .distinct()
            .toList();
    }

    private void collectDirectImageUrls(Object value, List<String> urls) {
        if (value instanceof String url) {
            if (StringUtils.hasText(url)) urls.add(url);
            return;
        }
        if (value instanceof List<?> list) {
            list.forEach(item -> collectDirectImageUrls(item, urls));
            return;
        }
        if (value instanceof Map<?, ?> map) {
            collectDirectImageUrls(map.get("url"), urls);
            collectDirectImageUrls(map.get("assetUrl"), urls);
        }
    }

    private List<String> videoAssetUrls(Map<String, Object> inputs) {
        List<String> urls = new ArrayList<>();
        Object upstream = inputs.get("upstream");
        if (!(upstream instanceof Map<?, ?> map)) return urls;
        map.values().forEach(value -> {
            if (!(value instanceof Map<?, ?> output)) return;
            String kind = output.get("kind") == null ? "" : String.valueOf(output.get("kind"));
            if (Set.of("video", "batchMaterial", "image", "result").contains(kind)) {
                collectAssetUrls(value, urls);
            }
        });
        return urls.stream().distinct().toList();
    }

    private void enrichEditorAudioUrls(Map<String, Object> config, Map<String, Object> inputs) {
        Object upstream = inputs.get("upstream");
        if (!(upstream instanceof Map<?, ?> map)) return;
        for (Object value : map.values()) {
            if (!(value instanceof Map<?, ?> output)) continue;
            String kind = output.get("kind") == null ? "" : String.valueOf(output.get("kind"));
            String mode = output.get("audioMode") == null ? "" : String.valueOf(output.get("audioMode"));
            String targetKey = "music".equals(kind) || ("audio".equals(kind) && "music".equalsIgnoreCase(mode))
                ? "musicUrl"
                : "voice".equals(kind) || "audio".equals(kind) ? "voiceUrl" : null;
            if (targetKey == null || config.get(targetKey) != null) continue;
            List<String> urls = new ArrayList<>();
            collectAssetUrls(value, urls);
            if (!urls.isEmpty()) config.put(targetKey, urls.get(0));
        }
    }

    private void enrichVideoFrameUrls(Map<String, Object> config, Map<String, Object> inputs) {
        Object upstream = inputs == null ? null : inputs.get("upstream");
        if (!(upstream instanceof Map<?, ?> upstreamMap)) return;
        putUpstreamAsset(config, upstreamMap, text(config, "firstFrameNodeId"), "firstFrameUrl");
        putUpstreamAsset(config, upstreamMap, text(config, "lastFrameNodeId"), "lastFrameUrl");
        Object referenceIds = config.get("referenceNodeIds");
        if (!(referenceIds instanceof List<?> ids)) return;
        List<String> referenceUrls = new ArrayList<>();
        for (Object id : ids) {
            Object nodeOutput = upstreamMap.get(String.valueOf(id));
            if (nodeOutput instanceof Map<?, ?> output
                && output.get("assetUrl") instanceof String url
                && StringUtils.hasText(url)) {
                referenceUrls.add(url);
            }
        }
        if (!referenceUrls.isEmpty()) config.put("referenceUrls", referenceUrls);
    }

    private void putUpstreamAsset(
        Map<String, Object> config,
        Map<?, ?> upstream,
        String nodeId,
        String targetKey
    ) {
        if (!StringUtils.hasText(nodeId)) return;
        Object nodeOutput = upstream.get(nodeId);
        if (nodeOutput instanceof Map<?, ?> output
            && output.get("assetUrl") instanceof String url
            && StringUtils.hasText(url)) {
            config.put(targetKey, url);
        }
    }

    private void collectAssetUrls(Object value, List<String> urls) {
        if (!(value instanceof Map<?, ?> map)) return;
        Object url = map.get("assetUrl");
        if (url != null && StringUtils.hasText(String.valueOf(url))) urls.add(String.valueOf(url));
        Object multiple = map.get("assetUrls");
        if (multiple instanceof List<?> list) {
            list.stream().filter(item -> item != null && StringUtils.hasText(String.valueOf(item)))
                .map(String::valueOf).forEach(urls::add);
        }
    }

    private String text(Map<String, Object> config, String key) {
        Object value = config.get(key);
        return value == null ? "" : String.valueOf(value);
    }

    private double decimal(Map<String, Object> config, String key, double fallback) {
        Object value = config == null ? null : config.get(key);
        if (value instanceof Number number) return number.doubleValue();
        try {
            return value == null ? fallback : Double.parseDouble(String.valueOf(value).replace("x", "").trim());
        } catch (NumberFormatException ignored) {
            return fallback;
        }
    }

    private int integer(Map<String, Object> config, String key, int fallback) {
        return (int) Math.round(decimal(config, key, fallback));
    }

    private int sampleRate(Object value) {
        String raw = value == null ? "24000" : String.valueOf(value).trim().toLowerCase();
        try {
            if (raw.endsWith("k")) return (int) Math.round(Double.parseDouble(raw.substring(0, raw.length() - 1)) * 1000);
            return Integer.parseInt(raw);
        } catch (NumberFormatException ignored) {
            return 24000;
        }
    }

    private String firstText(String... values) {
        for (String value : values) if (org.springframework.util.StringUtils.hasText(value)) return value;
        return "";
    }
}
