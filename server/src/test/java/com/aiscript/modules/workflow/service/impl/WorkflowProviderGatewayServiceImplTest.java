package com.aiscript.modules.workflow.service.impl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.junit.jupiter.api.Assertions.assertFalse;

import com.aiscript.integration.image.ImageGenerationClient;
import com.aiscript.integration.llm.LlmClient;
import com.aiscript.integration.audio.MusicGenerationClient;
import com.aiscript.integration.provider.AsyncProviderJobClient;
import com.aiscript.integration.tts.TtsClient;
import com.aiscript.integration.video.VideoAssemblyClient;
import com.aiscript.integration.video.VideoGenerationClient;
import com.aiscript.modules.workflow.dto.WorkflowProviderExecuteDTO;
import com.aiscript.modules.workflow.dto.WorkflowProviderPollDTO;
import com.aiscript.modules.system.entity.SysApiProviderConfig;
import com.aiscript.modules.system.service.ProviderConfigService;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;

class WorkflowProviderGatewayServiceImplTest {
    private final LlmClient llm = (system, user) -> "LLM:" + user;
    private final MusicGenerationClient music = (prompt, options) -> Map.of(
        "assetUrl", "https://cdn.example/music.mp3"
    );
    private final ImageGenerationClient image = (prompt, references, options) -> Map.of(
        "assetUrl", "https://cdn.example/image.png"
    );
    private final VideoGenerationClient video = prompt -> "https://cdn.example/video.mp4";
    private final VideoAssemblyClient editor = (clips, options) -> Map.of(
        "assetUrls", clips,
        "outputCount", clips.size()
    );
    private final TtsClient tts = (text, voice) -> "https://cdn.example/voice.mp3";

    @Test
    void routesTextNodeToExistingLlmClient() {
        WorkflowProviderGatewayServiceImpl service = service();
        WorkflowProviderExecuteDTO dto = request("text", Map.of("prompt", "生成卖点文案"));

        var result = service.execute(dto);

        assertEquals("LLM:生成卖点文案", result.getOutput().get("text"));
        assertEquals("text", result.getOutput().get("kind"));
    }

    @Test
    void passesDirectorAndSnapshotReferencesToImageGenerationWithoutDuplicates() {
        String snapshotUrl = "https://cdn.example/director-camera-1.png";
        ImageGenerationClient referenceAwareImage = (prompt, references, options) -> {
            assertEquals(List.of(snapshotUrl), references);
            assertEquals("configured-image-model", options.get("model"));
            return Map.of("assetUrl", "https://cdn.example/generated-scene.png");
        };
        WorkflowProviderGatewayServiceImpl service = new WorkflowProviderGatewayServiceImpl(
            llm, music, referenceAwareImage, video, editor, tts, null, null
        );
        WorkflowProviderExecuteDTO dto = request("image", Map.of(
            "prompt", "保持导演台构图生成产品场景图", "model", "configured-image-model"
        ));
        dto.setInputs(Map.of("upstream", Map.of(
            "director-1", Map.of("kind", "director", "assetUrl", snapshotUrl),
            "director-frame-1", Map.of("kind", "result", "assetUrl", snapshotUrl)
        )));

        var result = service.execute(dto);

        assertEquals("https://cdn.example/generated-scene.png", result.getOutput().get("assetUrl"));
    }

    @Test
    void routesImageNodeToDatabaseBackedImageClient() {
        WorkflowProviderGatewayServiceImpl service = service();

        var result = service.execute(request("image", Map.of("prompt", "产品场景图")));

        assertEquals("https://cdn.example/image.png", result.getOutput().get("assetUrl"));
    }

    @Test
    void imageNodeOwnReferencesAndUploadedFilesReachImageModel() {
        String mirrored = "https://cdn.example/mirror.png";
        String uploaded = "https://cdn.example/uploaded.png";
        ImageGenerationClient referenceAwareImage = (prompt, references, options) -> {
            assertEquals(List.of(mirrored, uploaded), references);
            return Map.of("assetUrl", "https://cdn.example/generated-with-refs.png");
        };
        WorkflowProviderGatewayServiceImpl service = new WorkflowProviderGatewayServiceImpl(
            llm, music, referenceAwareImage, video, editor, tts, null, null
        );
        WorkflowProviderExecuteDTO dto = request("image", Map.of(
            "prompt", "根据旁白者生成分镜图",
            "referenceUrls", List.of(mirrored),
            "uploadedReferences", List.of(Map.of("name", "旁白者", "url", uploaded))
        ));
        dto.setInputs(Map.of("upstream", Map.of(
            "script", Map.of("kind", "scriptGenerator"),
            "duplicate", Map.of("kind", "image", "assetUrl", mirrored)
        )));

        assertEquals(
            "https://cdn.example/generated-with-refs.png",
            service.execute(dto).getOutput().get("assetUrl")
        );
    }

    @Test
    void creativeLibraryReferenceImagesAndTemplateTextReachImageModel() {
        ImageGenerationClient referenceAwareImage = (prompt, references, options) -> {
            assertTrue(prompt.contains("产品置于窗边"));
            assertTrue(prompt.contains("保持角色身份一致"));
            assertTrue(prompt.contains("视觉风格参考：柔光日常"));
            assertTrue(prompt.contains("避免内容：不要改变产品包装"));
            assertEquals(3, references.size());
            assertTrue(references.containsAll(List.of("https://cdn.example/portrait.png", "https://cdn.example/sheet.png", "https://cdn.example/style.png")));
            assertEquals("chosen-model", options.get("model"));
            return Map.of("assetUrl", "https://cdn.example/result.png");
        };
        var service = new WorkflowProviderGatewayServiceImpl(llm, music, referenceAwareImage, video, editor, tts, null, null);
        var dto = request("image", Map.of("prompt", "产品置于窗边", "model", "chosen-model"));
        dto.setInputs(Map.of("upstream", Map.of(
            "character", Map.of("resource", "保持角色身份一致", "assetUrl", "https://cdn.example/portrait.png", "assetUrls", List.of("https://cdn.example/portrait.png", "https://cdn.example/sheet.png")),
            "style", Map.of("resource", "视觉风格参考：柔光日常\n避免内容：不要改变产品包装", "assetUrl", "https://cdn.example/style.png")
        )));
        assertEquals("https://cdn.example/result.png", service.execute(dto).getOutput().get("assetUrl"));
    }

    @Test
    void effectIsPassedToVideoAsCreativeTextNotAsPreviewFootage() {
        VideoGenerationClient effectAwareVideo = prompt -> {
            assertTrue(prompt.contains("产品视频"));
            assertTrue(prompt.contains("镜头缓慢环绕30度"));
            assertFalse(prompt.contains("preview.mp4"));
            return "https://cdn.example/result.mp4";
        };
        var service = new WorkflowProviderGatewayServiceImpl(llm, music, image, effectAwareVideo, editor, tts, null, null);
        var dto = request("video", Map.of("prompt", "产品视频"));
        dto.setInputs(Map.of("upstream", Map.of("effect", Map.of(
            "resource", "镜头缓慢环绕30度", "templateOnly", true, "assetUrls", List.of(),
            "resourcePreviewVideoUrl", "https://cdn.example/preview.mp4"
        ))));
        assertEquals("https://cdn.example/result.mp4", service.execute(dto).getOutput().get("assetUrl"));
    }

    @Test
    void generatedVideoIsTrimmedToScriptShotDuration() {
        VideoAssemblyClient durationAwareEditor = new VideoAssemblyClient() {
            @Override
            public Map<String, Object> assemble(List<String> clips, Map<String, Object> options) {
                return Map.of("assetUrl", "unused");
            }

            @Override
            public String trimVideo(String videoUrl, double seconds) {
                assertEquals(1.5, seconds);
                return "https://cdn.example/trimmed-1.5s.mp4";
            }
        };
        WorkflowProviderGatewayServiceImpl service = new WorkflowProviderGatewayServiceImpl(
            llm, music, image, video, durationAwareEditor, tts, null, null
        );
        WorkflowProviderExecuteDTO dto = request("video", Map.of(
            "prompt", "第 2 镜视频",
            "durationSeconds", 1.5,
            "targetDurationSeconds", 1.5
        ));

        var output = service.execute(dto).getOutput();

        assertEquals("https://cdn.example/trimmed-1.5s.mp4", output.get("assetUrl"));
        assertEquals(1.5, output.get("durationSeconds"));
        assertTrue(Boolean.TRUE.equals(output.get("durationTrimmed")));
    }

    @Test
    void asyncVideoKeepsTargetDurationUntilFinalPoll() {
        AtomicInteger polls = new AtomicInteger();
        AsyncProviderJobClient async = new AsyncProviderJobClient() {
            @Override
            public boolean enabled(SysApiProviderConfig provider) { return true; }

            @Override
            public Map<String, Object> acceptSubmission(SysApiProviderConfig provider, Map<String, Object> response) {
                return Map.of("status", "pending", "taskId", "task-1");
            }

            @Override
            public Map<String, Object> poll(SysApiProviderConfig provider, String taskId) {
                return polls.incrementAndGet() == 1
                    ? Map.of("status", "pending", "taskId", taskId)
                    : Map.of("status", "success", "taskId", taskId, "assetUrl", "https://cdn.example/four-seconds.mp4");
            }
        };
        SysApiProviderConfig provider = new SysApiProviderConfig();
        provider.setId(7);
        provider.setProviderType("video");
        provider.setProviderName("豆包视频");
        ProviderConfigService providerConfigs = new ProviderConfigService() {
            @Override public com.aiscript.common.api.PageResult<com.aiscript.modules.system.vo.ProviderConfigVO> page(
                com.aiscript.common.pagination.PageQuery query, String providerType) { throw new UnsupportedOperationException(); }
            @Override public com.aiscript.modules.system.vo.ProviderConfigVO save(
                Integer id, com.aiscript.modules.system.dto.ProviderConfigSaveDTO dto) { throw new UnsupportedOperationException(); }
            @Override public void delete(Integer id) { throw new UnsupportedOperationException(); }
            @Override public SysApiProviderConfig firstEnabled(String providerType) { return provider; }
            @Override public SysApiProviderConfig resolveEnabled(String providerType, String model) { return provider; }
            @Override public List<SysApiProviderConfig> listEnabled() { return List.of(provider); }
            @Override public SysApiProviderConfig getEnabled(Integer id) { return provider; }
        };
        VideoGenerationClient pendingVideo = new VideoGenerationClient() {
            @Override public String generateVideo(String prompt) { return "unused"; }
            @Override public Map<String, Object> generateVideoResult(
                String prompt, String model, Map<String, Object> options
            ) {
                return Map.of("status", "pending", "taskId", "task-1");
            }
        };
        VideoAssemblyClient trimmer = new VideoAssemblyClient() {
            @Override public Map<String, Object> assemble(List<String> clips, Map<String, Object> options) {
                return Map.of("assetUrl", "unused");
            }
            @Override public String trimVideo(String videoUrl, double seconds) {
                assertEquals(1.5, seconds);
                return "https://cdn.example/trimmed-1.5s.mp4";
            }
        };
        WorkflowProviderGatewayServiceImpl service = new WorkflowProviderGatewayServiceImpl(
            llm, music, image, pendingVideo, trimmer, tts, providerConfigs, async
        );
        WorkflowProviderExecuteDTO execute = request("video", Map.of(
            "durationSeconds", 1.5,
            "targetDurationSeconds", 1.5
        ));
        assertEquals("pending", service.execute(execute).getOutput().get("status"));

        WorkflowProviderPollDTO poll = new WorkflowProviderPollDTO();
        poll.setTenantId(1);
        poll.setRunId("10");
        poll.setNodeId("node-1");
        poll.setProviderId("7");
        poll.setTaskId("task-1");
        assertEquals("pending", service.poll(poll).getOutput().get("status"));
        assertEquals(
            "https://cdn.example/trimmed-1.5s.mp4",
            service.poll(poll).getOutput().get("assetUrl")
        );
    }

    private WorkflowProviderGatewayServiceImpl service() {
        return new WorkflowProviderGatewayServiceImpl(llm, music, image, video, editor, tts, null, null);
    }

    private WorkflowProviderExecuteDTO request(String kind, Map<String, Object> config) {
        WorkflowProviderExecuteDTO dto = new WorkflowProviderExecuteDTO();
        dto.setTenantId(1);
        dto.setRunId("10");
        dto.setNodeId("node-1");
        dto.setNodeKind(kind);
        dto.setConfig(config);
        dto.setInputs(Map.of("upstream", Map.of()));
        return dto;
    }
}
