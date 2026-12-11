package com.aiscript.integration.tts;

import com.aiscript.common.exception.BusinessException;
import com.aiscript.framework.storage.StorageClient;
import java.io.ByteArrayInputStream;
import java.io.File;
import java.io.InputStream;
import java.nio.file.Files;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;

/** 本地 edge-tts 兜底：未配置 TTS Provider 时直接合成并上传 */
@Slf4j
@Component
@RequiredArgsConstructor
public class EdgeTtsLocalClient {

    private final StorageClient storageClient;

    public boolean available() {
        return new File(python()).exists();
    }

    private static String python() {
        String configured = System.getenv("TTS_PYTHON");
        if (configured != null && !configured.isBlank()) {
            return configured;
        }
        File root = new File(System.getProperty("user.dir")).getParentFile();
        return new File(root, "workflow-runner/.venv/bin/python").getAbsolutePath();
    }

    public Map<String, Object> synthesize(String text, String voice) {
        String resolvedVoice = voice == null || voice.isBlank() ? "zh-CN-XiaoxiaoNeural" : voice;
        if (text == null || text.isBlank()) {
            throw new BusinessException("台词不能为空");
        }
        File output = null;
        try {
            output = File.createTempFile("tts-", ".mp3");
            Process process = new ProcessBuilder(
                python(), "-m", "edge_tts",
                "--voice", resolvedVoice,
                "--text", text,
                "--write-media", output.getAbsolutePath()
            ).redirectErrorStream(true).start();
            if (!process.waitFor(90, TimeUnit.SECONDS)) {
                process.destroyForcibly();
                throw new BusinessException("语音合成超时");
            }
            byte[] audio = Files.readAllBytes(output.toPath());
            if (audio.length == 0) {
                throw new BusinessException("语音合成失败");
            }
            String objectKey = "tts/" + LocalDate.now() + "/" + UUID.randomUUID().toString().replace("-", "") + ".mp3";
            try (InputStream input = new ByteArrayInputStream(audio)) {
                storageClient.putObject(objectKey, input, audio.length, "audio/mpeg");
            }
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("status", "done");
            result.put("assetUrl", storageClient.presignedUrl(objectKey));
            result.put("objectKey", objectKey);
            result.put("voice", resolvedVoice);
            result.put("size", audio.length);
            return result;
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            log.warn("edge-tts 合成失败 voice={}", resolvedVoice, exception);
            throw new BusinessException("语音合成失败：" + exception.getMessage());
        } finally {
            if (output != null) {
                try { Files.deleteIfExists(output.toPath()); } catch (Exception ignored) { }
            }
        }
    }
}
