package com.aiscript.integration.provider;

import com.aiscript.modules.system.entity.SysApiProviderConfig;
import java.util.Map;

/**
 * Provider-specific asynchronous task protocol.
 *
 * <p>Implementations own the provider's exact task id, status and result mapping. The generic
 * JSON-path implementation remains the fallback for providers without a dedicated adapter.</p>
 */
public interface AsyncProviderPollingAdapter {
    boolean supports(SysApiProviderConfig provider);

    Map<String, Object> acceptSubmission(SysApiProviderConfig provider, Map<String, Object> response);

    Map<String, Object> poll(SysApiProviderConfig provider, String taskId);

    /**
     * 覆盖提交地址。返回 null 表示沿用提供商配置的接口地址。
     * 部分厂商的提交与查询是同一前缀下的不同路径，需要按平台推导。
     */
    default String submissionUrl(SysApiProviderConfig provider) {
        return null;
    }

    /**
     * 覆盖提交请求体。返回 null 表示使用客户端默认的 {model, prompt} 结构。
     * 例如火山方舟要求 {"model":..., "content":[{"type":"text","text":...}]}。
     */
    /** 带参考图（首帧/尾帧）的提交体，默认忽略参考图 */
    default Map<String, Object> submissionPayload(SysApiProviderConfig provider, String prompt, String model, java.util.List<String> referenceUrls) {
        return submissionPayload(provider, prompt, model);
    }

    /** 带节点选项的提交体，包含时长、比例、分辨率、音频、水印、种子等画布参数。 */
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
