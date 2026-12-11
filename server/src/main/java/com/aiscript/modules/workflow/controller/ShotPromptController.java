package com.aiscript.modules.workflow.controller;

import com.aiscript.common.api.R;
import com.aiscript.modules.workflow.service.ShotPromptService;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 智能合成镜头提示词：分镜提示词 + 视频运动提示词 */
@RestController
@RequestMapping("/api/shot-prompts")
public class ShotPromptController {
    private final ShotPromptService shotPromptService;

    public ShotPromptController(ShotPromptService shotPromptService) {
        this.shotPromptService = shotPromptService;
    }

    @PostMapping("/jobs")
    public R<Map<String, Object>> startJob(@RequestBody Map<String, Object> payload) {
        List<Map<String, Object>> shots = shots(payload);
        List<Map<String, Object>> assets = assets(payload);
        return R.ok(Map.of("jobId", shotPromptService.startJob(shots, assets)));
    }

    @GetMapping("/jobs/{jobId}")
    public R<Map<String, Object>> jobState(@PathVariable String jobId) {
        return R.ok(shotPromptService.jobState(jobId));
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> shots(Map<String, Object> payload) {
        return payload.get("shots") instanceof List<?> list ? (List<Map<String, Object>>) list : List.of();
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> assets(Map<String, Object> payload) {
        return payload.get("assets") instanceof List<?> list
            ? list.stream().map(item -> item instanceof Map<?, ?> map
                ? (Map<String, Object>) map
                : Map.<String, Object>of("name", String.valueOf(item))).toList()
            : List.of();
    }

    @PostMapping
    public R<List<Map<String, Object>>> generate(@RequestBody Map<String, Object> payload) {
        List<Map<String, Object>> shots = shots(payload);
        List<Map<String, Object>> assets = assets(payload);
        return R.ok(shotPromptService.generate(shots, assets));
    }
}
