package com.aiscript.modules.workflow.controller;

import com.aiscript.common.api.R;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.integration.provider.ModelParamsApplier;
import com.aiscript.modules.system.service.ProviderConfigService;
import com.aiscript.modules.workflow.vo.WorkflowModelOptionVO;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/workflow/models")
public class WorkflowModelCatalogController {
    private final ProviderConfigService providerConfigService;

    public WorkflowModelCatalogController(ProviderConfigService providerConfigService) {
        this.providerConfigService = providerConfigService;
    }

    @GetMapping
    public R<List<WorkflowModelOptionVO>> list() {
        return R.ok(providerConfigService.listEnabled().stream().map(provider -> {
            Map<String, Object> config = JsonUtils.toMap(provider.getConfigJson());
            Object configuredModel = config.get("model");
            String model = configuredModel == null
                ? provider.getProviderName()
                : String.valueOf(configuredModel);
            return new WorkflowModelOptionVO(
                String.valueOf(provider.getId()),
                provider.getProviderType(),
                provider.getProviderName(),
                provider.getPlatform(),
                model,
                params(config),
                ModelParamsApplier.params(config)
            );
        }).toList());
    }

    /** config_json.params 是该模型支持的参数选项，例如 {"resolution":["1K","2K"],"batchSize":[1,2,4]} */
    @SuppressWarnings("unchecked")
    private Map<String, Object> params(Map<String, Object> config) {
        Object value = config.get("params");
        return value instanceof Map<?, ?> map ? (Map<String, Object>) map : Map.of();
    }
}
