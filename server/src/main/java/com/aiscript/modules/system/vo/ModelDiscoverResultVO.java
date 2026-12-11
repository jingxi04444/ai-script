package com.aiscript.modules.system.vo;

import java.util.List;
import lombok.Data;

@Data
public class ModelDiscoverResultVO {
    /** 厂商是否有可用的模型列表接口 */
    private Boolean supported;
    /** 实际请求的地址，密钥已脱敏 */
    private String sourceUrl;
    /** 失败原因或提示 */
    private String message;
    private List<DiscoveredModelVO> models;
}
