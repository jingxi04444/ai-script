package com.aiscript.modules.system.dto;

import lombok.Data;

/**
 * 探测某个提供商支持哪些模型。
 * 新建提供商时可以直接传 endpointUrl + apiKey；已保存的提供商只传 providerId 即可复用加密存储的 Key。
 */
@Data
public class ModelDiscoverDTO {
    private Integer providerId;
    private String endpointUrl;
    private String platform;
    private String apiKey;
}
