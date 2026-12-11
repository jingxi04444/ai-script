package com.aiscript.integration.provider;

import com.aiscript.modules.system.entity.SysApiProviderConfig;
import java.util.Map;

public interface AsyncProviderJobClient {
    boolean enabled(SysApiProviderConfig provider);

    Map<String, Object> acceptSubmission(SysApiProviderConfig provider, Map<String, Object> response);

    Map<String, Object> poll(SysApiProviderConfig provider, String taskId);

    /** 专用提交地址，null 表示沿用提供商配置的接口地址 */
    default String submissionUrl(SysApiProviderConfig provider) {
        return null;
    }

    /** 专用提交请求体，null 表示使用客户端默认的 {model, prompt} 结构 */
    default Map<String, Object> submissionPayload(SysApiProviderConfig provider, String prompt, String model, java.util.List<String> referenceUrls) {
        return submissionPayload(provider, prompt, model);
    }

    default Map<String, Object> submissionPayload(
        SysApiProviderConfig provider,
        String prompt,
        String model,
        java.util.List<String> referenceUrls,
        Map<String, Object> options
    ) {
        return submissionPayload(provider, prompt, model, referenceUrls);
    }

    default Map<String, Object> submissionPayload(SysApiProviderConfig provider, String prompt, String model) {
        return null;
    }
}
