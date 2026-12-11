package com.aiscript.modules.workflow.vo;

import java.util.Map;
import lombok.AllArgsConstructor;
import lombok.Data;

@Data
@AllArgsConstructor
public class WorkflowModelOptionVO {
    private String providerId;
    private String providerType;
    private String providerName;
    private String platform;
    private String model;
    /** 该模型支持的参数选项，来自 config_json.params；为空时前端使用默认选项 */
    private Map<String, Object> params;
    /** 模型固定参数，来自 config_json.model_params，画布按 showInCanvas 决定是否展示 */
    private java.util.List<Map<String, Object>> modelParams;
}
