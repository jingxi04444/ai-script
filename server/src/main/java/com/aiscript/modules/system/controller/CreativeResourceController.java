package com.aiscript.modules.system.controller;

import com.aiscript.common.api.PageResult;
import com.aiscript.common.api.R;
import com.aiscript.modules.system.dto.CreativeResourceQueryDTO;
import com.aiscript.modules.system.dto.VoiceCloneDTO;
import com.aiscript.modules.system.dto.VoiceDesignDTO;
import com.aiscript.modules.system.dto.VoicePreviewDTO;
import com.aiscript.modules.system.service.CreativeResourceService;
import com.aiscript.modules.system.service.VoiceProfileService;
import com.aiscript.modules.system.vo.CreativeResourceVO;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/creative-resources")
public class CreativeResourceController {
    private final CreativeResourceService service;
    private final VoiceProfileService voiceProfileService;

    public CreativeResourceController(CreativeResourceService service, VoiceProfileService voiceProfileService) {
        this.service = service;
        this.voiceProfileService = voiceProfileService;
    }

    @GetMapping("/voices")
    public R<List<Map<String, Object>>> voices() {
        return R.ok(voiceProfileService.listProvidersAndVoices());
    }

    @PostMapping("/voices/preview")
    public R<Map<String, Object>> previewProviderVoice(@RequestBody VoicePreviewDTO payload) {
        return R.ok(voiceProfileService.previewProviderVoice(payload));
    }

    /** 给角色绑定完整音色配置，兼容旧版仅传 voice 字符串。 */
    @PutMapping("/{id}/voice")
    public R<Map<String, Object>> updateVoice(@PathVariable Long id, @RequestBody Map<String, Object> payload) {
        return R.ok(voiceProfileService.saveVoice(id, payload));
    }

    @PostMapping("/{id}/voice/clone")
    public R<Map<String, Object>> cloneVoice(@PathVariable Long id, @RequestBody VoiceCloneDTO payload) {
        return R.ok(voiceProfileService.cloneVoice(id, payload));
    }

    @PostMapping("/{id}/voice/design")
    public R<Map<String, Object>> designVoice(@PathVariable Long id, @RequestBody VoiceDesignDTO payload) {
        return R.ok(voiceProfileService.designVoice(id, payload));
    }

    @PostMapping("/voices/design-preview")
    public R<Map<String, Object>> designVoicePreview(@RequestBody VoiceDesignDTO payload) {
        return R.ok(voiceProfileService.designVoicePreview(payload));
    }

    @PostMapping("/{id}/voice/refresh")
    public R<Map<String, Object>> refreshVoice(@PathVariable Long id) {
        return R.ok(voiceProfileService.refreshVoice(id));
    }

    @PostMapping("/{id}/voice/preview")
    public R<Map<String, Object>> previewVoice(@PathVariable Long id, @RequestBody(required = false) Map<String, Object> payload) {
        String text = payload == null || payload.get("text") == null ? "" : String.valueOf(payload.get("text"));
        return R.ok(voiceProfileService.previewVoice(id, text));
    }

    @GetMapping
    public R<PageResult<CreativeResourceVO>> list(@Valid CreativeResourceQueryDTO query) { return R.ok(service.publishedPage(query)); }
    @GetMapping("/{id}")
    public R<CreativeResourceVO> detail(@PathVariable Long id) { return R.ok(service.publishedDetail(id)); }
}
