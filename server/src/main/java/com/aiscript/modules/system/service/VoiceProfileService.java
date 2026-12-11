package com.aiscript.modules.system.service;

import com.aiscript.modules.system.dto.VoiceCloneDTO;
import com.aiscript.modules.system.dto.VoiceDesignDTO;
import com.aiscript.modules.system.dto.VoicePreviewDTO;
import java.util.List;
import java.util.Map;

public interface VoiceProfileService {
    List<Map<String, Object>> listProvidersAndVoices();

    Map<String, Object> saveVoice(Long resourceId, Map<String, Object> payload);

    Map<String, Object> cloneVoice(Long resourceId, VoiceCloneDTO request);

    Map<String, Object> designVoice(Long resourceId, VoiceDesignDTO request);

    Map<String, Object> designVoicePreview(VoiceDesignDTO request);

    Map<String, Object> refreshVoice(Long resourceId);

    Map<String, Object> previewVoice(Long resourceId, String text);

    Map<String, Object> previewProviderVoice(VoicePreviewDTO request);
}
