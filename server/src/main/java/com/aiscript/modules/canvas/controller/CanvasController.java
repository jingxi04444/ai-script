package com.aiscript.modules.canvas.controller;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.aiscript.common.api.R;
import com.aiscript.common.api.ResultCode;
import com.aiscript.common.exception.BusinessException;
import com.aiscript.modules.canvas.entity.AiCanvas;
import com.aiscript.modules.canvas.mapper.AiCanvasMapper;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import java.time.LocalDateTime;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 同一项目下的多个画布 */
@RestController
@RequestMapping("/api")
@RequiredArgsConstructor
public class CanvasController {

    private final AiCanvasMapper canvasMapper;
    private final ObjectMapper objectMapper;

    @GetMapping("/projects/{projectId}/canvases")
    public R<List<AiCanvas>> list(@PathVariable Long projectId) {
        return R.ok(canvasMapper.selectList(new LambdaQueryWrapper<AiCanvas>()
            .eq(AiCanvas::getProjectId, projectId)
            .orderByAsc(AiCanvas::getSortNo)
            .orderByAsc(AiCanvas::getId)));
    }

    @PostMapping("/projects/{projectId}/canvases")
    public R<AiCanvas> create(@PathVariable Long projectId, @RequestBody Map<String, Object> payload) {
        AiCanvas canvas = new AiCanvas();
        canvas.setProjectId(projectId);
        canvas.setName(String.valueOf(payload.getOrDefault("name", "未命名画布")));
        canvas.setGraphJson((String) payload.get("graphJson"));
        canvas.setSortNo(0);
        canvasMapper.insert(canvas);
        return R.ok(canvas);
    }

    @PutMapping("/canvases/{id}")
    public R<AiCanvas> update(@PathVariable Long id, @RequestBody Map<String, Object> payload) {
        AiCanvas canvas = canvasMapper.selectById(id);
        if (canvas == null) {
            throw new com.aiscript.common.exception.BusinessException("画布不存在");
        }
        if (payload.get("name") != null) {
            canvas.setName(String.valueOf(payload.get("name")));
        }
        if (payload.get("graphJson") != null) {
            canvas.setGraphJson(preserveNewerNodeData(
                canvas.getGraphJson(),
                String.valueOf(payload.get("graphJson"))
            ));
        }
        // The selected entity already has updateTime, which strict fill does not overwrite.
        canvas.setUpdateTime(LocalDateTime.now());
        canvasMapper.updateById(canvas);
        return R.ok(canvas);
    }

    /**
     * Prompt generation is saved through the node patch endpoint. A delayed
     * whole-canvas autosave can still contain an older graph snapshot, so keep
     * the newer per-node prompt payload when its revision is higher.
     */
    private String preserveNewerNodeData(String existingGraphJson, String incomingGraphJson) {
        if (existingGraphJson == null || existingGraphJson.isBlank()) {
            return incomingGraphJson;
        }
        try {
            Map<String, Object> existingGraph = objectMapper.readValue(
                existingGraphJson,
                new TypeReference<>() {}
            );
            Map<String, Object> incomingGraph = objectMapper.readValue(
                incomingGraphJson,
                new TypeReference<>() {}
            );
            Object existingRawNodes = existingGraph.get("nodes");
            Object incomingRawNodes = incomingGraph.get("nodes");
            if (!(existingRawNodes instanceof List<?> existingNodes)
                || !(incomingRawNodes instanceof List<?> incomingNodes)) {
                return incomingGraphJson;
            }
            Map<String, Map<String, Object>> existingDataByNode = new LinkedHashMap<>();
            for (Object rawNode : existingNodes) {
                if (rawNode instanceof Map<?, ?> node
                    && node.get("data") instanceof Map<?, ?> rawData) {
                    @SuppressWarnings("unchecked")
                    Map<String, Object> data = (Map<String, Object>) rawData;
                    existingDataByNode.put(String.valueOf(node.get("id")), data);
                }
            }
            for (Object rawNode : incomingNodes) {
                if (!(rawNode instanceof Map<?, ?> rawNodeMap)
                    || !(rawNodeMap.get("data") instanceof Map<?, ?> rawIncomingData)) {
                    continue;
                }
                @SuppressWarnings("unchecked")
                Map<String, Object> incomingData = (Map<String, Object>) rawIncomingData;
                Map<String, Object> existingData = existingDataByNode.get(String.valueOf(rawNodeMap.get("id")));
                if (existingData == null) continue;
                if ("scriptGenerator".equals(String.valueOf(incomingData.get("kind")))
                    && revision(existingData, "promptsRevision") > revision(incomingData, "promptsRevision")) {
                    for (String key : List.of("shotPrompts", "scriptPrompts", "promptsRevision")) {
                        if (existingData.containsKey(key)) {
                            incomingData.put(key, existingData.get(key));
                        }
                    }
                    if (existingData.get("scriptSteps") instanceof Map<?, ?> existingSteps
                        && incomingData.get("scriptSteps") instanceof Map<?, ?> incomingSteps) {
                        Map<String, Object> mergedSteps = new LinkedHashMap<>();
                        incomingSteps.forEach((key, value) -> mergedSteps.put(String.valueOf(key), value));
                        if (existingSteps.containsKey("prompts")) {
                            mergedSteps.put("prompts", existingSteps.get("prompts"));
                        }
                        incomingData.put("scriptSteps", mergedSteps);
                    }
                }
                if (revision(existingData, "resultRevision") > revision(incomingData, "resultRevision")) {
                    for (String key : List.of(
                        "status", "progress", "taskId", "outputUrl", "outputText", "errorMessage", "resultRevision"
                    )) {
                        if (existingData.containsKey(key)) {
                            incomingData.put(key, existingData.get(key));
                        }
                    }
                }
            }
            return objectMapper.writeValueAsString(incomingGraph);
        } catch (Exception ignored) {
            return incomingGraphJson;
        }
    }

    private long revision(Map<String, Object> data, String key) {
        Object value = data.get(key);
        return value instanceof Number number ? number.longValue() : 0L;
    }

    /**
     * Persist one node's changing data (for example generated shot prompts)
     * without resubmitting a potentially very large whole-canvas graph.
     */
    @PatchMapping("/canvases/{id}/nodes/{nodeId}/data")
    public R<AiCanvas> patchNodeData(
        @PathVariable Long id,
        @PathVariable String nodeId,
        @RequestBody Map<String, Object> payload
    ) {
        AiCanvas canvas = canvasMapper.selectById(id);
        if (canvas == null) {
            throw new BusinessException(ResultCode.NOT_FOUND, "画布不存在");
        }
        try {
            Map<String, Object> graph = objectMapper.readValue(
                canvas.getGraphJson() == null ? "{}" : canvas.getGraphJson(),
                new TypeReference<>() {}
            );
            Object rawNodes = graph.get("nodes");
            if (!(rawNodes instanceof List<?> nodes)) {
                throw new BusinessException(ResultCode.PARAM_ERROR, "画布节点数据不存在");
            }
            boolean found = false;
            for (Object item : nodes) {
                if (!(item instanceof Map<?, ?> rawNode) || !nodeId.equals(String.valueOf(rawNode.get("id")))) {
                    continue;
                }
                @SuppressWarnings("unchecked")
                Map<String, Object> node = (Map<String, Object>) rawNode;
                Object rawData = node.get("data");
                Map<String, Object> data = rawData instanceof Map<?, ?> current
                    ? new LinkedHashMap<>((Map<String, Object>) current)
                    : new LinkedHashMap<>();
                data.putAll(payload);
                node.put("data", data);
                node.put("selected", false);
                found = true;
                break;
            }
            if (!found) {
                throw new BusinessException(ResultCode.NOT_FOUND, "画布节点不存在");
            }
            canvas.setGraphJson(objectMapper.writeValueAsString(graph));
            canvas.setUpdateTime(LocalDateTime.now());
            canvasMapper.updateById(canvas);
            return R.ok(canvas);
        } catch (BusinessException exception) {
            throw exception;
        } catch (Exception exception) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "画布节点数据保存失败");
        }
    }

    @DeleteMapping("/canvases/{id}")
    public R<Void> delete(@PathVariable Long id) {
        if (canvasMapper.deleteById(id) != 1) {
            throw new BusinessException(ResultCode.NOT_FOUND, "画布不存在或已删除");
        }
        return R.ok(null);
    }
}
