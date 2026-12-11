package com.aiscript.integration.video;

import java.util.Map;

public interface VideoGenerationClient {
    String generateVideo(String prompt);

    default String generateVideo(String prompt, String model) {
        return generateVideo(prompt);
    }

    default Map<String, Object> generateVideoResult(String prompt, String model) {
        return Map.of("assetUrl", generateVideo(prompt, model));
    }


    /** 带画布参数的调用，便于应用模型参数配置 */
    default Map<String, Object> generateVideoResult(String prompt, String model, Map<String, Object> options) {
        return generateVideoResult(prompt, model);
    }
}
