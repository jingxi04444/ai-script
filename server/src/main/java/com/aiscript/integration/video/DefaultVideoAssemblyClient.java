package com.aiscript.integration.video;

import com.aiscript.common.api.ResultCode;
import com.aiscript.common.exception.BusinessException;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.framework.storage.StorageClient;
import com.aiscript.framework.secret.SecretCipherService;
import com.aiscript.integration.provider.AsyncProviderJobClient;
import com.aiscript.modules.system.entity.SysApiProviderConfig;
import com.aiscript.modules.system.service.ProviderConfigService;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

@Component
public class DefaultVideoAssemblyClient implements VideoAssemblyClient {
    private final ProviderConfigService providerConfigService;
    private final SecretCipherService secretCipherService;
    private final StorageClient storageClient;
    private final HttpClient httpClient = HttpClient.newHttpClient();
    private final AsyncProviderJobClient asyncProviderJobClient;

    public DefaultVideoAssemblyClient(
        ProviderConfigService providerConfigService,
        SecretCipherService secretCipherService,
        AsyncProviderJobClient asyncProviderJobClient,
        StorageClient storageClient
    ) {
        this.providerConfigService = providerConfigService;
        this.secretCipherService = secretCipherService;
        this.asyncProviderJobClient = asyncProviderJobClient;
        this.storageClient = storageClient;
    }

    @Override
    public Map<String, Object> assemble(List<String> clipUrls, Map<String, Object> options) {
        String requestedModel = options == null || options.get("model") == null
            ? null
            : String.valueOf(options.get("model"));
        SysApiProviderConfig provider = providerConfigService.resolveEnabled("editor", requestedModel);
        if (provider == null) provider = providerConfigService.resolveEnabled("video_editor", requestedModel);
        if (provider == null || !StringUtils.hasText(provider.getEndpointUrl())) {
            return assembleLocally(clipUrls, options);
        }
        Map<String, Object> providerConfig = JsonUtils.toMap(provider.getConfigJson());
        Map<String, Object> payload = new LinkedHashMap<>();
        Object defaults = providerConfig.get("request_defaults");
        if (defaults instanceof Map<?, ?> values) {
            values.forEach((key, value) -> payload.put(String.valueOf(key), value));
        }
        if (providerConfig.get("model") != null) payload.put("model", providerConfig.get("model"));
        else if (StringUtils.hasText(requestedModel)) payload.put("model", requestedModel);
        payload.put("clips", clipUrls == null ? List.of() : clipUrls);
        payload.put("outputCount", count(options));
        if (options != null) {
            copyIfPresent(options, payload, "script");
            copyIfPresent(options, payload, "musicUrl");
            copyIfPresent(options, payload, "voiceUrl");
            copyIfPresent(options, payload, "aspectRatio");
            copyIfPresent(options, payload, "durationSeconds");
        }

        HttpRequest.Builder request = HttpRequest.newBuilder()
            .uri(URI.create(provider.getEndpointUrl()))
            .timeout(Duration.ofMillis(provider.getTimeoutMs() == null ? 300_000 : provider.getTimeoutMs()))
            .header("Content-Type", "application/json")
            .POST(HttpRequest.BodyPublishers.ofString(JsonUtils.toJson(payload)));
        if (StringUtils.hasText(provider.getApiKeyEncrypted())) {
            request.header("Authorization", "Bearer " + secretCipherService.decrypt(provider.getApiKeyEncrypted()));
        }
        try {
            HttpResponse<String> response = httpClient.send(request.build(), HttpResponse.BodyHandlers.ofString());
            if (response.statusCode() < 200 || response.statusCode() >= 300) {
                throw new BusinessException(ResultCode.PROVIDER_ERROR, "视频合成 Provider 调用失败：" + response.statusCode());
            }
            Map<String, Object> body = JsonUtils.toMap(response.body());
            if (asyncProviderJobClient.enabled(provider)) {
                return asyncProviderJobClient.acceptSubmission(provider, body);
            }
            List<String> urls = new ArrayList<>();
            collectUrls(body.get("data"), urls);
            collectUrls(body.get("output"), urls);
            collectUrls(body.get("urls"), urls);
            collectUrls(body.get("url"), urls);
            if (urls.isEmpty()) {
                throw new BusinessException(ResultCode.PROVIDER_ERROR, "视频合成 Provider 未返回可识别的视频地址");
            }
            return Map.of(
                "assetUrl", urls.get(0),
                "assetUrls", urls,
                "outputCount", urls.size(),
                "provider", provider.getProviderName()
            );
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "视频合成 Provider 调用被中断");
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "视频合成 Provider 调用失败：" + exception.getMessage());
        }
    }

    @Override
    public String trimVideo(String videoUrl, double seconds) {
        if (!StringUtils.hasText(videoUrl) || seconds <= 0) return videoUrl;
        Path workspace = null;
        try {
            workspace = Files.createTempDirectory("ai-script-video-trim-");
            Path input = download(videoUrl, workspace.resolve("source-video"));
            Path output = workspace.resolve("trimmed.mp4");
            Process process = new ProcessBuilder(
                "ffmpeg", "-y", "-i", input.toString(),
                "-t", String.format(java.util.Locale.ROOT, "%.3f", seconds),
                "-map", "0:v:0", "-map", "0:a:0?",
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "20",
                "-c:a", "aac", "-b:a", "128k",
                "-movflags", "+faststart", output.toString()
            ).redirectErrorStream(true).start();
            boolean finished = process.waitFor(180, TimeUnit.SECONDS);
            if (!finished) {
                process.destroyForcibly();
                throw new BusinessException(ResultCode.PROVIDER_ERROR, "视频时长裁切超时");
            }
            String processLog = new String(process.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
            if (process.exitValue() != 0 || !Files.isRegularFile(output) || Files.size(output) == 0) {
                String detail = processLog.replaceAll("\\s+", " ").trim();
                if (detail.length() > 800) detail = detail.substring(0, 800);
                throw new BusinessException(
                    ResultCode.PROVIDER_ERROR,
                    "视频时长裁切失败" + (StringUtils.hasText(detail) ? "：" + detail : "")
                );
            }
            String objectKey = "outputs/" + LocalDate.now().format(DateTimeFormatter.ofPattern("yyyyMMdd"))
                + "/" + UUID.randomUUID().toString().replace("-", "") + ".mp4";
            try (InputStream inputStream = Files.newInputStream(output)) {
                storageClient.putObject(objectKey, inputStream, Files.size(output), "video/mp4");
            }
            return storageClient.presignedUrl(objectKey);
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "视频时长裁切被中断");
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "视频时长裁切失败：" + exception.getMessage());
        } finally {
            deleteQuietly(workspace);
        }
    }

    private int count(Map<String, Object> options) {
        Object value = options == null ? null : options.get("outputCount");
        int count = value instanceof Number number ? number.intValue() : 10;
        return Math.max(1, Math.min(20, count));
    }

    private void copyIfPresent(Map<String, Object> source, Map<String, Object> target, String key) {
        if (source.get(key) != null) target.put(key, source.get(key));
    }

    private void collectUrls(Object value, List<String> urls) {
        if (value instanceof String text && StringUtils.hasText(text)) {
            urls.add(text);
        } else if (value instanceof List<?> list) {
            list.forEach(item -> collectUrls(item, urls));
        } else if (value instanceof Map<?, ?> map) {
            Object url = map.get("url");
            if (url != null) collectUrls(url, urls);
            Object videoUrl = map.get("video_url");
            if (videoUrl != null) collectUrls(videoUrl, urls);
        }
    }

    private Map<String, Object> assembleLocally(List<String> clipUrls, Map<String, Object> options) {
        String videoUrl = clipUrls == null ? null : clipUrls.stream().filter(StringUtils::hasText).findFirst().orElse(null);
        String audioUrl = firstText(options, "voiceUrl", "musicUrl");
        if (!StringUtils.hasText(videoUrl) || !StringUtils.hasText(audioUrl)) {
            throw new BusinessException(
                ResultCode.PROVIDER_ERROR,
                "未配置视频合成 Provider，且本地合成需要至少一个视频和一条配音或音乐"
            );
        }
        Path workspace = null;
        try {
            workspace = Files.createTempDirectory("ai-script-video-assembly-");
            Path video = download(videoUrl, workspace.resolve("source-video"));
            Path audio = download(audioUrl, workspace.resolve("source-audio"));
            Path output = workspace.resolve("result.mp4");
            Process process = new ProcessBuilder(
                "ffmpeg", "-y", "-i", video.toString(), "-i", audio.toString(),
                "-filter_complex", "[1:a]apad[a]",
                "-map", "0:v:0", "-map", "[a]",
                "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
                "-shortest", "-movflags", "+faststart", output.toString()
            ).redirectErrorStream(true).start();
            boolean finished = process.waitFor(180, TimeUnit.SECONDS);
            if (!finished) {
                process.destroyForcibly();
                throw new BusinessException(ResultCode.PROVIDER_ERROR, "本地视频合成超时");
            }
            String processLog = new String(process.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
            if (process.exitValue() != 0 || !Files.isRegularFile(output) || Files.size(output) == 0) {
                String detail = processLog.replaceAll("\\s+", " ").trim();
                if (detail.length() > 800) detail = detail.substring(0, 800);
                throw new BusinessException(
                    ResultCode.PROVIDER_ERROR,
                    "本地视频合成失败" + (StringUtils.hasText(detail) ? "：" + detail : "")
                );
            }
            String objectKey = "exports/" + LocalDate.now().format(DateTimeFormatter.ofPattern("yyyyMMdd"))
                + "/" + UUID.randomUUID().toString().replace("-", "") + ".mp4";
            try (InputStream input = Files.newInputStream(output)) {
                storageClient.putObject(objectKey, input, Files.size(output), "video/mp4");
            }
            String url = storageClient.presignedUrl(objectKey);
            return Map.of(
                "assetUrl", url,
                "assetUrls", List.of(url),
                "outputCount", 1,
                "provider", "本地 FFmpeg",
                "localAssembly", true
            );
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "本地视频合成被中断");
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "本地视频合成失败：" + exception.getMessage());
        } finally {
            deleteQuietly(workspace);
        }
    }

    private Path download(String source, Path prefix) throws Exception {
        URI uri = URI.create(source);
        if (!Set.of("http", "https").contains(uri.getScheme())) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "视频合成素材地址必须是 HTTP(S)");
        }
        Path target = Path.of(prefix + suffix(uri.getPath()));
        HttpResponse<Path> response = httpClient.send(
            HttpRequest.newBuilder(uri)
                .timeout(Duration.ofMinutes(2))
                .GET()
                .build(),
            HttpResponse.BodyHandlers.ofFile(target)
        );
        if (response.statusCode() < 200 || response.statusCode() >= 300 || !Files.isRegularFile(target)) {
            throw new BusinessException(ResultCode.PROVIDER_ERROR, "下载视频合成素材失败：HTTP " + response.statusCode());
        }
        return target;
    }

    private String suffix(String path) {
        String normalized = path == null ? "" : path.toLowerCase(java.util.Locale.ROOT);
        for (String candidate : List.of(".mp4", ".mov", ".webm", ".mp3", ".wav", ".m4a", ".aac")) {
            if (normalized.endsWith(candidate)) return candidate;
        }
        return ".bin";
    }

    private String firstText(Map<String, Object> options, String... keys) {
        if (options == null) return null;
        for (String key : keys) {
            Object value = options.get(key);
            if (value != null && StringUtils.hasText(String.valueOf(value))) return String.valueOf(value);
        }
        return null;
    }

    private void deleteQuietly(Path directory) {
        if (directory == null) return;
        try (var paths = Files.walk(directory)) {
            paths.sorted(java.util.Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (Exception ignored) {
                }
            });
        } catch (Exception ignored) {
        }
    }
}
