package com.aiscript.modules.workflow.service.impl;

import com.aiscript.common.exception.BusinessException;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.framework.tenant.TenantContext;
import com.aiscript.modules.brief.service.BriefService;
import com.aiscript.modules.brief.vo.BriefVO;
import com.aiscript.modules.script.service.ScriptReviewService;
import com.aiscript.modules.script.service.ScriptService;
import com.aiscript.modules.script.vo.ScriptVO;
import com.aiscript.modules.workflow.dto.SceneNoticeSaveDTO;
import com.aiscript.modules.workflow.entity.AiSceneNoticePlan;
import com.aiscript.modules.workflow.mapper.AiSceneNoticePlanMapper;
import com.aiscript.modules.workflow.service.SceneNoticeService;
import com.aiscript.modules.workflow.vo.SceneNoticeVO;
import com.aiscript.security.LoginUser;
import com.baomidou.mybatisplus.core.toolkit.Wrappers;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

@Service
public class SceneNoticeServiceImpl implements SceneNoticeService {
    private static final int MAX_SCENES = 20;
    private static final int MAX_PLANNED_SCRIPTS = 100;
    private static final int MAX_IMAGE_URL_LENGTH = 2_000_000;

    private final AiSceneNoticePlanMapper mapper;
    private final BriefService briefService;
    private final ScriptService scriptService;
    private final ScriptReviewService accessService;
    private final ObjectMapper objectMapper;

    public SceneNoticeServiceImpl(AiSceneNoticePlanMapper mapper, BriefService briefService,
                                  ScriptService scriptService, ScriptReviewService accessService,
                                  ObjectMapper objectMapper) {
        this.mapper = mapper;
        this.briefService = briefService;
        this.scriptService = scriptService;
        this.accessService = accessService;
        this.objectMapper = objectMapper;
    }

    @Override
    public SceneNoticeVO get(Integer projectId) {
        accessService.internalAccessForProject(projectId);
        AiSceneNoticePlan saved = find(projectId, currentUser());
        return saved == null ? null : toVO(saved);
    }

    @Override
    public SceneNoticeVO preview(Integer projectId, SceneNoticeSaveDTO dto) {
        accessService.internalAccessForProject(projectId);
        SceneNoticeVO result = new SceneNoticeVO();
        result.setProjectId(String.valueOf(projectId));
        result.setDraft(dto);
        result.setPlan(objectMapper.valueToTree(buildPlan(projectId, dto)));
        return result;
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public SceneNoticeVO save(Integer projectId, SceneNoticeSaveDTO dto) {
        accessService.internalAccessForProject(projectId);
        Map<String, Object> plan = buildPlan(projectId, dto);
        LoginUser user = currentUser();
        AiSceneNoticePlan saved = find(projectId, user);
        if (saved == null) {
            saved = new AiSceneNoticePlan();
            saved.setProjectId(projectId);
            saved.setTenantId(tenantId(user));
            saved.setCreateBy(user.getUserId());
            saved.setVersion(1);
        } else {
            saved.setVersion(saved.getVersion() + 1);
        }
        saved.setDraftJson(JsonUtils.toJson(dto));
        saved.setPlanJson(JsonUtils.toJson(plan));
        saved.setUpdateBy(user.getUserId());
        if (saved.getId() == null) mapper.insert(saved); else mapper.updateById(saved);
        return toVO(saved);
    }

    /**
     * Builds a shooting notice from explicitly selected scripts. A scene owns a planned
     * script quota, and every selected script may belong to only one scene.
     */
    private Map<String, Object> buildPlan(Integer projectId, SceneNoticeSaveDTO dto) {
        if (dto == null || dto.getScenes() == null || dto.getScenes().isEmpty()) {
            throw new BusinessException("请至少设置一个场景");
        }
        if (dto.getScenes().size() > MAX_SCENES) {
            throw new BusinessException("最多支持 " + MAX_SCENES + " 个场景");
        }

        List<BriefVO> briefs = briefService.list(projectId);
        List<ScriptVO> scripts = scriptService.list(projectId);
        Map<String, ScriptVO> scriptsById = new HashMap<>();
        for (ScriptVO script : scripts) {
            if (StringUtils.hasText(script.getId())) scriptsById.put(script.getId(), script);
        }
        Map<String, BriefVO> briefsById = new HashMap<>();
        for (BriefVO brief : briefs) {
            if (StringUtils.hasText(brief.getId())) briefsById.put(brief.getId(), brief);
        }

        Set<String> assignedScriptIds = new HashSet<>();
        List<Map<String, Object>> scenes = new ArrayList<>();
        List<Map<String, Object>> rows = new ArrayList<>();
        int totalPlanned = 0;
        int totalSelected = 0;

        for (int index = 0; index < dto.getScenes().size(); index++) {
            SceneNoticeSaveDTO.SceneSettingDTO setting = dto.getScenes().get(index);
            if (setting == null) throw new BusinessException("场景配置不能为空");

            String name = StringUtils.hasText(setting.getName()) ? setting.getName().trim() : "场景 " + (index + 1);
            if (name.length() > 120) throw new BusinessException("场景名称不能超过 120 个字");

            Integer plannedValue = setting.getPlannedScriptCount();
            if (plannedValue == null || plannedValue < 1 || plannedValue > MAX_PLANNED_SCRIPTS) {
                throw new BusinessException("每个场景的计划脚本数须为 1–" + MAX_PLANNED_SCRIPTS + " 条");
            }
            int planned = plannedValue;

            List<String> requestedIds = setting.getScriptIds() == null ? List.of() : setting.getScriptIds();
            if (requestedIds.size() > planned) {
                throw new BusinessException("「" + name + "」已选脚本超过计划数量");
            }

            String imageUrl = setting.getImageUrl() == null ? "" : setting.getImageUrl().trim();
            if (imageUrl.length() > MAX_IMAGE_URL_LENGTH) throw new BusinessException("场景图片地址过长");
            String note = setting.getNote() == null ? "" : setting.getNote().trim();
            if (note.length() > 2000) throw new BusinessException("场景备注不能超过 2000 个字");

            List<Map<String, Object>> assignments = new ArrayList<>();
            Map<String, Map<String, Object>> models = new LinkedHashMap<>();
            Set<String> sceneScriptIds = new HashSet<>();

            for (String scriptId : requestedIds) {
                if (!StringUtils.hasText(scriptId)) throw new BusinessException("脚本标识不能为空");
                if (!sceneScriptIds.add(scriptId)) throw new BusinessException("同一场景不能重复加入同一条脚本");
                if (!assignedScriptIds.add(scriptId)) throw new BusinessException("同一条脚本不能加入多个场景");

                ScriptVO script = scriptsById.get(scriptId);
                if (script == null) throw new BusinessException("所选脚本不存在或不属于当前项目");

                BriefVO brief = StringUtils.hasText(script.getBriefId()) ? briefsById.get(script.getBriefId()) : null;
                String modelId = brief != null ? "brief-" + brief.getId() : "unlinked-scripts";
                String modelName = brief == null ? "未关联型号" : firstText(brief.getProductModel(), brief.getProductName(), brief.getName(), "未关联型号");
                String productName = brief == null ? "未关联 Brief 的脚本" : firstText(brief.getProductName(), brief.getName(), modelName);

                Map<String, Object> model = models.get(modelId);
                if (model == null) {
                    model = new LinkedHashMap<>();
                    model.put("id", modelId);
                    model.put("name", modelName);
                    model.put("count", 0);
                    models.put(modelId, model);
                }
                model.put("count", (int) model.get("count") + 1);

                Map<String, Object> assignment = new LinkedHashMap<>();
                assignment.put("scriptId", script.getId());
                assignment.put("scriptName", script.getName());
                assignment.put("modelId", modelId);
                assignment.put("modelName", modelName);
                assignment.put("productName", productName);
                assignment.put("briefId", script.getBriefId());
                assignment.put("status", script.getStatus());
                assignment.put("duration", script.getDuration());
                assignments.add(assignment);
            }

            int selected = requestedIds.size();
            int number = index + 1;
            String sceneId = StringUtils.hasText(setting.getId()) ? setting.getId().trim() : "scene-" + number;
            List<Map<String, Object>> sceneModels = new ArrayList<>(models.values());

            Map<String, Object> scene = new LinkedHashMap<>();
            scene.put("id", sceneId);
            scene.put("number", number);
            scene.put("name", name);
            scene.put("imageUrl", imageUrl);
            scene.put("note", note);
            scene.put("plannedScriptCount", planned);
            scene.put("selectedCount", selected);
            scene.put("overLimit", selected > planned);
            scene.put("models", sceneModels);
            scene.put("assignments", assignments);
            scenes.add(scene);

            Map<String, Object> row = new LinkedHashMap<>();
            row.put("sceneId", sceneId);
            row.put("sceneNumber", number);
            row.put("sceneName", name);
            row.put("imageUrl", imageUrl);
            row.put("plannedCount", planned);
            row.put("selectedCount", selected);
            row.put("note", note);
            row.put("models", sceneModels);
            row.put("overLimit", selected > planned);
            rows.add(row);

            totalPlanned += planned;
            totalSelected += selected;
        }

        Map<String, Object> plan = new LinkedHashMap<>();
        plan.put("scenes", scenes);
        plan.put("rows", rows);
        plan.put("sceneCount", scenes.size());
        plan.put("totalPlanned", totalPlanned);
        plan.put("totalSelected", totalSelected);
        plan.put("totalScripts", totalSelected);
        return plan;
    }

    private String firstText(String... values) {
        for (String value : values) {
            if (StringUtils.hasText(value)) return value.trim();
        }
        return "";
    }

    private AiSceneNoticePlan find(Integer projectId, LoginUser user) {
        return mapper.selectOne(Wrappers.<AiSceneNoticePlan>lambdaQuery()
            .eq(AiSceneNoticePlan::getTenantId, tenantId(user))
            .eq(AiSceneNoticePlan::getProjectId, projectId)
            .eq(AiSceneNoticePlan::getCreateBy, user.getUserId()).last("LIMIT 1"));
    }

    private SceneNoticeVO toVO(AiSceneNoticePlan saved) {
        SceneNoticeVO vo = new SceneNoticeVO();
        vo.setId(String.valueOf(saved.getId())); vo.setProjectId(String.valueOf(saved.getProjectId()));
        vo.setVersion(saved.getVersion());
        vo.setDraft(JsonUtils.fromJson(saved.getDraftJson(), SceneNoticeSaveDTO.class));
        try { vo.setPlan(objectMapper.readTree(saved.getPlanJson())); }
        catch (JsonProcessingException error) { throw new IllegalStateException("场景通告图数据损坏", error); }
        vo.setUpdatedAt(saved.getUpdateTime() == null ? null : saved.getUpdateTime().toString());
        return vo;
    }

    private LoginUser currentUser() {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getPrincipal() instanceof LoginUser user)) throw new BusinessException("请先登录");
        return user;
    }

    private Integer tenantId(LoginUser user) {
        return TenantContext.getTenantId() == null ? user.getTenantId() : TenantContext.getTenantId();
    }
}
