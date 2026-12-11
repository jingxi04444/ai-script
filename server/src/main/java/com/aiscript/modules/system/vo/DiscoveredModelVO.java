package com.aiscript.modules.system.vo;

import lombok.AllArgsConstructor;
import lombok.Data;

@Data
@AllArgsConstructor
public class DiscoveredModelVO {
    private String modelKey;
    /** 按模型名称猜测的能力类型，前端可修改 */
    private String suggestedModality;
}
