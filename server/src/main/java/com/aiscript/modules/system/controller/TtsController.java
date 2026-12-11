package com.aiscript.modules.system.controller;

import java.io.File;
import java.nio.file.Files;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import com.aiscript.common.api.R;
import com.aiscript.framework.storage.StorageClient;
import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Edge-TTS 试听：调用本地 python 的 edge_tts 生成 mp3 */
@Slf4j
@RestController
@RequestMapping({"/api/tts", "/api/internal/tts"})
@RequiredArgsConstructor
public class TtsController {

    private final StorageClient storageClient;

    @Value("${aiscript.workflow.provider-gateway.token:}")
    private String gatewayToken;

    /** 供 runner 调用的内部合成接口，X-Workflow-Token 校验 */
    @PostMapping("/internal/synthesize")
    public R<Map<String, Object>> internalSynthesize(
        @RequestHeader(value = "X-Workflow-Token", required = false) String token,
        @RequestBody Map<String, Object> payload
    ) throws Exception {
        if (gatewayToken == null || gatewayToken.isBlank() || !gatewayToken.equals(token)) {
            throw new com.aiscript.common.exception.BusinessException("内部鉴权失败");
        }
        return synthesize(payload);
    }

    private static String python() {
        String configured = System.getenv("TTS_PYTHON");
        if (configured != null && !configured.isBlank()) {
            return configured;
        }
        File root = new File(System.getProperty("user.dir")).getParentFile();
        return new File(root, "workflow-runner/.venv/bin/python").getAbsolutePath();
    }

    /** 合成并上传，返回可访问的音频地址，供配音节点使用 */
    @PostMapping("/synthesize")
    public R<Map<String, Object>> synthesize(@RequestBody Map<String, Object> payload) throws Exception {
        String voice = String.valueOf(payload.getOrDefault("voice", "zh-CN-XiaoxiaoNeural"));
        String text = String.valueOf(payload.getOrDefault("text", ""));
        if (text.isBlank()) {
            throw new com.aiscript.common.exception.BusinessException("台词不能为空");
        }
        byte[] audio = render(voice, text);
        if (audio == null || audio.length == 0) {
            throw new com.aiscript.common.exception.BusinessException("语音合成失败");
        }
        String objectKey = "tts/" + LocalDate.now() + "/" + UUID.randomUUID().toString().replace("-", "") + ".mp3";
        try (InputStream input = new ByteArrayInputStream(audio)) {
            storageClient.putObject(objectKey, input, audio.length, "audio/mpeg");
        }
        Map<String, Object> result = new HashMap<>();
        result.put("url", storageClient.presignedUrl(objectKey));
        result.put("objectKey", objectKey);
        result.put("voice", voice);
        result.put("size", audio.length);
        return R.ok(result);
    }

    @PostMapping("/preview")
    public ResponseEntity<byte[]> preview(@RequestBody Map<String, Object> payload) throws Exception {
        String voice = String.valueOf(payload.getOrDefault("voice", "zh-CN-XiaoxiaoNeural"));
        String text = String.valueOf(payload.getOrDefault("text", "你好，我是晓晓。"));
        byte[] audio = render(voice, text);
        return audio == null ? ResponseEntity.status(502).build() : ResponseEntity.ok()
            .contentType(MediaType.parseMediaType("audio/mpeg"))
            .body(audio);
    }

    private byte[] render(String voice, String text) throws Exception {
        File output = File.createTempFile("tts-", ".mp3");
        try {
            Process process = new ProcessBuilder(
                python(), "-m", "edge_tts",
                "--voice", voice,
                "--text", text,
                "--write-media", output.getAbsolutePath()
            ).redirectErrorStream(true).start();
            if (!process.waitFor(60, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                return null;
            }
            if (output.length() == 0) {
                log.warn("edge-tts produced empty audio for voice={}", voice);
                return null;
            }
            return Files.readAllBytes(output.toPath());
        } finally {
            Files.deleteIfExists(output.toPath());
        }
    }
}
