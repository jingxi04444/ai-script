package com.aiscript.modules.system.service.impl;

import com.aiscript.common.api.ResultCode;
import com.aiscript.common.exception.BusinessException;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.integration.tts.TtsClient;
import com.aiscript.integration.tts.TtsSynthesisRequest;
import com.aiscript.integration.tts.VoiceProfile;
import com.aiscript.integration.tts.VolcengineSpeechClient;
import com.aiscript.modules.system.dto.VoiceCloneDTO;
import com.aiscript.modules.system.dto.VoiceDesignDTO;
import com.aiscript.modules.system.dto.VoicePreviewDTO;
import com.aiscript.modules.system.entity.SysApiProviderConfig;
import com.aiscript.modules.system.entity.SysCreativeResource;
import com.aiscript.modules.system.mapper.SysCreativeResourceMapper;
import com.aiscript.modules.system.service.ProviderConfigService;
import com.aiscript.modules.system.service.VoiceProfileService;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

@Service
public class VoiceProfileServiceImpl implements VoiceProfileService {
    private static final List<Map<String, Object>> DEFAULT_VOLCENGINE_VOICES = List.of(
        voice("zh_female_vv_uranus_bigtts", "Vivi 2.0", "女 · 通用"),
        voice("zh_female_xiaohe_uranus_bigtts", "小何 2.0", "女 · 通用"),
        voice("zh_male_m191_uranus_bigtts", "云舟 2.0", "男 · 通用"),
        voice("zh_male_taocheng_uranus_bigtts", "小天 2.0", "男 · 通用"),
        voice("zh_female_shuangkuaisisi_uranus_bigtts", "爽快思思 2.0", "女 · 视频配音"),
        voice("zh_male_jieshuoxiaoming_uranus_bigtts", "解说小明 2.0", "男 · 解说")
    );

    private final ProviderConfigService providerConfigService;
    private final SysCreativeResourceMapper resourceMapper;
    private final VolcengineSpeechClient volcengineSpeechClient;
    private final TtsClient ttsClient;
    private final ObjectMapper json;

    public VoiceProfileServiceImpl(
        ProviderConfigService providerConfigService,
        SysCreativeResourceMapper resourceMapper,
        VolcengineSpeechClient volcengineSpeechClient,
        TtsClient ttsClient,
        ObjectMapper json
    ) {
        this.providerConfigService = providerConfigService;
        this.resourceMapper = resourceMapper;
        this.volcengineSpeechClient = volcengineSpeechClient;
        this.ttsClient = ttsClient;
        this.json = json;
    }

    @Override
    public List<Map<String, Object>> listProvidersAndVoices() {
        return providerConfigService.listEnabled().stream()
            .filter(provider -> "tts".equalsIgnoreCase(provider.getProviderType()))
            .map(provider -> {
                Map<String, Object> config = JsonUtils.toMap(provider.getConfigJson());
                Map<String, Object> result = new LinkedHashMap<>();
                result.put("providerId", String.valueOf(provider.getId()));
                result.put("providerName", provider.getProviderName());
                result.put("platform", provider.getPlatform());
                result.put("model", text(config.get("model")));
                result.put("resourceId", defaultResourceId(provider, config));
                result.put("voices", configuredVoices(config, provider));
                result.put("supportsClone", volcengineSpeechClient.supports(provider));
                result.put("supportsDesign", volcengineSpeechClient.supports(provider));
                return result;
            })
            .toList();
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> saveVoice(Long resourceId, Map<String, Object> payload) {
        SysCreativeResource resource = findResource(resourceId);
        VoiceProfile profile = VoiceProfile.from(payload);
        if (profile == null) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "请选择有效音色");
        }
        SysApiProviderConfig provider = provider(profile.providerId());
        if (provider == null) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "音色对应的 TTS Provider 不存在或已停用");
        }
        VoiceProfile normalized = new VoiceProfile(
            String.valueOf(provider.getId()),
            provider.getPlatform(),
            firstText(profile.resourceId(), defaultResourceId(provider, JsonUtils.toMap(provider.getConfigJson()))),
            profile.speakerId(),
            firstText(profile.displayName(), profile.speakerId()),
            firstText(profile.model(), text(JsonUtils.toMap(provider.getConfigJson()).get("model")))
        );
        saveProfile(resource, normalized, "preset", "ready");
        return profileResult(resource, normalized, "preset", "ready");
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> cloneVoice(Long resourceId, VoiceCloneDTO request) {
        SysCreativeResource resource = findResource(resourceId);
        SysApiProviderConfig provider = requireVolcengineProvider(request == null ? null : request.getProviderId());
        requireText(request.getObjectKey(), "请先上传音色样本");
        Map<String, Object> response = volcengineSpeechClient.cloneVoice(
            provider,
            request.getObjectKey(),
            request.getSampleText(),
            request.getSpeakerId(),
            request.getDemoText(),
            request.getLanguage() == null ? 0 : request.getLanguage()
        );
        String speakerId = firstText(text(response.get("speakerId")), request.getSpeakerId());
        String status = voiceStatus(response);
        VoiceProfile profile = new VoiceProfile(
            String.valueOf(provider.getId()),
            provider.getPlatform(),
            "seed-icl-2.0",
            speakerId,
            firstText(request.getDisplayName(), resource.getName() + " · 复刻音色"),
            "seed-icl-2.0"
        );
        saveProfile(resource, profile, "clone", status);
        return profileResult(resource, profile, "clone", status);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> designVoice(Long resourceId, VoiceDesignDTO request) {
        SysCreativeResource resource = findResource(resourceId);
        SysApiProviderConfig provider = requireVolcengineProvider(request == null ? null : request.getProviderId());
        requireText(request.getTextPrompt(), "请填写音色描述");
        requireText(request.getText(), "请填写试听台词");
        Map<String, Object> response = volcengineSpeechClient.designVoice(
            provider,
            request.getTextPrompt(),
            request.getText(),
            request.getSpeakerId(),
            request.getLanguage() == null ? 0 : request.getLanguage()
        );
        String speakerId = firstText(text(response.get("speakerId")), request.getSpeakerId());
        String status = voiceStatus(response);
        VoiceProfile profile = new VoiceProfile(
            String.valueOf(provider.getId()),
            provider.getPlatform(),
            "seed-icl-2.0",
            speakerId,
            firstText(request.getDisplayName(), resource.getName() + " · 设计音色"),
            "seed-icl-2.0"
        );
        saveProfile(resource, profile, "design", status);
        return profileResult(resource, profile, "design", status);
    }

    @Override
    public Map<String, Object> designVoicePreview(VoiceDesignDTO request) {
        SysApiProviderConfig provider = requireVolcengineProvider(request == null ? null : request.getProviderId());
        requireText(request.getTextPrompt(), "请填写音色描述");
        requireText(request.getText(), "请填写试听台词");
        Map<String, Object> response = volcengineSpeechClient.designVoice(
            provider,
            request.getTextPrompt(),
            request.getText(),
            request.getSpeakerId(),
            request.getLanguage() == null ? 0 : request.getLanguage()
        );
        VoiceProfile profile = new VoiceProfile(
            String.valueOf(provider.getId()),
            provider.getPlatform(),
            "seed-icl-2.0",
            firstText(text(response.get("speakerId")), request.getSpeakerId()),
            firstText(request.getDisplayName(), "角色造型室 · 设计音色"),
            "seed-icl-2.0"
        );
        Map<String, Object> result = new LinkedHashMap<>(profile.toMap());
        result.put("status", voiceStatus(response));
        result.put("origin", "design");
        return result;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> refreshVoice(Long resourceId) {
        SysCreativeResource resource = findResource(resourceId);
        Map<String, Object> config = config(resource);
        VoiceProfile profile = VoiceProfile.from(config.get("voiceProfile"));
        if (profile == null) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "角色尚未配置音色");
        }
        SysApiProviderConfig provider = requireVolcengineProvider(profile.providerId());
        Map<String, Object> response = volcengineSpeechClient.getVoice(provider, profile.speakerId());
        String status = voiceStatus(response);
        saveProfile(resource, profile, text(config.get("voiceOrigin")), status);
        return profileResult(resource, profile, firstText(text(config.get("voiceOrigin")), "clone"), status);
    }

    @Override
    public Map<String, Object> previewVoice(Long resourceId, String text) {
        SysCreativeResource resource = findResource(resourceId);
        VoiceProfile profile = VoiceProfile.from(config(resource).get("voiceProfile"));
        if (profile == null) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "请先为角色选择音色");
        }
        TtsSynthesisRequest request = new TtsSynthesisRequest(
            StringUtils.hasText(text) ? text.trim() : "你好，我是" + resource.getName() + "。",
            profile,
            profile.model(),
            1,
            0,
            1,
            "mp3",
            24000
        );
        return ttsClient.synthesizeResult(request);
    }

    @Override
    public Map<String, Object> previewProviderVoice(VoicePreviewDTO request) {
        if (request == null || !StringUtils.hasText(request.getSpeakerId())) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "请选择有效音色");
        }
        SysApiProviderConfig provider = provider(request.getProviderId());
        if (provider == null || !"tts".equalsIgnoreCase(provider.getProviderType())) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "音色对应的 TTS Provider 不存在或已停用");
        }
        Map<String, Object> config = JsonUtils.toMap(provider.getConfigJson());
        VoiceProfile profile = new VoiceProfile(
            String.valueOf(provider.getId()),
            provider.getPlatform(),
            firstText(request.getResourceId(), defaultResourceId(provider, config)),
            request.getSpeakerId(),
            firstText(request.getDisplayName(), request.getSpeakerId()),
            firstText(request.getModel(), text(config.get("model")))
        );
        TtsSynthesisRequest synthesis = new TtsSynthesisRequest(
            firstText(request.getText(), "你好，这是当前音色的试听效果。"),
            profile,
            profile.model(),
            1,
            0,
            1,
            "mp3",
            24000
        );
        return ttsClient.synthesizeResult(synthesis);
    }

    private void saveProfile(SysCreativeResource resource, VoiceProfile profile, String origin, String status) {
        Map<String, Object> config = config(resource);
        Map<String, Object> stored = new LinkedHashMap<>(profile.toMap());
        stored.put("status", status);
        stored.put("origin", firstText(origin, "preset"));
        config.put("voiceProfile", stored);
        config.put("voice", profile.speakerId());
        resource.setConfigJson(writeJson(config));
        if (resourceMapper.updateById(resource) != 1) {
            throw new BusinessException(ResultCode.CONFLICT, "角色音色更新冲突，请刷新后重试");
        }
    }

    private Map<String, Object> profileResult(
        SysCreativeResource resource,
        VoiceProfile profile,
        String origin,
        String status
    ) {
        Map<String, Object> result = new LinkedHashMap<>(profile.toMap());
        result.put("resourceId", String.valueOf(resource.getId()));
        result.put("resourceName", resource.getName());
        result.put("origin", origin);
        result.put("status", status);
        return result;
    }

    private SysApiProviderConfig requireVolcengineProvider(String providerId) {
        SysApiProviderConfig provider = provider(providerId);
        if (provider == null || !"tts".equalsIgnoreCase(provider.getProviderType())) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "请选择已启用的 TTS Provider");
        }
        if (!volcengineSpeechClient.supports(provider)) {
            throw new BusinessException(ResultCode.BUSINESS_ERROR, "当前 Provider 不支持火山音色复刻或音色设计");
        }
        return provider;
    }

    private SysApiProviderConfig provider(String providerId) {
        if (StringUtils.hasText(providerId)) {
            try {
                return providerConfigService.getEnabled(Integer.valueOf(providerId.trim()));
            } catch (NumberFormatException ignored) {
                return null;
            }
        }
        return providerConfigService.firstEnabled("tts");
    }

    private List<Map<String, Object>> configuredVoices(
        Map<String, Object> config,
        SysApiProviderConfig provider
    ) {
        Object value = config.get("voices");
        if (value instanceof List<?> list && !list.isEmpty()) {
            List<Map<String, Object>> voices = new ArrayList<>();
            for (Object item : list) {
                if (item instanceof Map<?, ?> map) {
                    String speakerId = firstText(text(map.get("speakerId")), text(map.get("id")));
                    if (!StringUtils.hasText(speakerId)) continue;
                    voices.add(voice(
                        speakerId,
                        firstText(text(map.get("displayName")), text(map.get("name")), speakerId),
                        firstText(text(map.get("meta")), text(map.get("description")), provider.getProviderName())
                    ));
                } else if (item != null && StringUtils.hasText(String.valueOf(item))) {
                    voices.add(voice(String.valueOf(item), String.valueOf(item), provider.getProviderName()));
                }
            }
            return voices;
        }
        return volcengineSpeechClient.supports(provider) ? DEFAULT_VOLCENGINE_VOICES : List.of();
    }

    private String defaultResourceId(SysApiProviderConfig provider, Map<String, Object> config) {
        String configured = text(config.get("resource_id"));
        if (StringUtils.hasText(configured)) return configured;
        return volcengineSpeechClient.supports(provider) ? "seed-tts-2.0" : "";
    }

    private SysCreativeResource findResource(Long id) {
        if (id == null || id <= 0) throw new BusinessException(ResultCode.PARAM_ERROR, "角色 ID 不正确");
        SysCreativeResource resource = resourceMapper.selectById(id);
        if (resource == null || !"character".equals(resource.getType())) {
            throw new BusinessException(ResultCode.NOT_FOUND, "角色不存在");
        }
        return resource;
    }

    private Map<String, Object> config(SysCreativeResource resource) {
        return JsonUtils.toMap(resource.getConfigJson());
    }

    private String writeJson(Object value) {
        try {
            return json.writeValueAsString(value);
        } catch (JsonProcessingException exception) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "音色配置格式不正确");
        }
    }

    private static String voiceStatus(Map<String, Object> response) {
        String raw = text(response.get("status"));
        if (Set.of("2", "4", "success", "active", "ready").contains(raw.toLowerCase())) return "ready";
        if (Set.of("3", "failed", "error").contains(raw.toLowerCase())) return "failed";
        return "training";
    }

    private static void requireText(String value, String message) {
        if (!StringUtils.hasText(value)) throw new BusinessException(ResultCode.PARAM_ERROR, message);
    }

    private static String firstText(String... values) {
        for (String value : values) if (StringUtils.hasText(value)) return value.trim();
        return "";
    }

    private static String text(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }

    private static Map<String, Object> voice(String speakerId, String displayName, String meta) {
        return Map.of("speakerId", speakerId, "displayName", displayName, "meta", meta);
    }
}
