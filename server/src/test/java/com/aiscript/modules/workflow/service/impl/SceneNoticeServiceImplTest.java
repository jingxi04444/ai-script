package com.aiscript.modules.workflow.service.impl;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.aiscript.common.exception.BusinessException;
import com.aiscript.modules.brief.service.BriefService;
import com.aiscript.modules.brief.vo.BriefVO;
import com.aiscript.modules.script.service.ScriptReviewService;
import com.aiscript.modules.script.service.ScriptService;
import com.aiscript.modules.script.vo.ScriptVO;
import com.aiscript.modules.workflow.dto.SceneNoticeSaveDTO;
import com.aiscript.modules.workflow.mapper.AiSceneNoticePlanMapper;
import com.aiscript.modules.workflow.vo.SceneNoticeVO;
import com.aiscript.security.LoginUser;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;

class SceneNoticeServiceImplTest {
    private BriefService briefs;
    private ScriptService scripts;
    private SceneNoticeServiceImpl service;

    @BeforeEach
    void setUp() {
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(
            LoginUser.builder().userId(3).tenantId(1).build(), null));
        briefs = mock(BriefService.class);
        scripts = mock(ScriptService.class);

        BriefVO brief = new BriefVO();
        brief.setId("12");
        brief.setName("产品资料");
        brief.setProductName("烟机");
        brief.setProductModel("MJ10");
        when(briefs.list(7)).thenReturn(List.of(brief));

        List<ScriptVO> scriptList = new ArrayList<>();
        for (int index = 1; index <= 3; index++) {
            ScriptVO script = new ScriptVO();
            script.setId("s" + index);
            script.setName("脚本 " + index);
            script.setBriefId("12");
            script.setStatus("approved");
            scriptList.add(script);
        }
        when(scripts.list(7)).thenReturn(scriptList);

        service = new SceneNoticeServiceImpl(mock(AiSceneNoticePlanMapper.class), briefs,
            scripts, mock(ScriptReviewService.class), new ObjectMapper());
    }

    @AfterEach
    void clearSecurity() {
        SecurityContextHolder.clearContext();
    }

    @Test
    void buildsNoticeFromExplicitSceneScriptSelection() {
        SceneNoticeSaveDTO request = new SceneNoticeSaveDTO();
        request.setScenes(List.of(
            scene("scene-1", "白色系厨房", 5, "s1", "s2"),
            scene("scene-2", "黑白厨房", 5, "s3")
        ));

        SceneNoticeVO result = service.preview(7, request);

        assertEquals(2, result.getPlan().path("scenes").size());
        assertEquals(2, result.getPlan().path("rows").size());
        assertEquals(10, result.getPlan().path("totalPlanned").asInt());
        assertEquals(3, result.getPlan().path("totalSelected").asInt());
        assertEquals(3, result.getPlan().path("totalScripts").asInt());
        assertEquals(2, result.getPlan().path("scenes").get(0).path("selectedCount").asInt());
        assertEquals("白色系厨房", result.getPlan().path("rows").get(0).path("sceneName").asText());
        assertEquals("MJ10", result.getPlan().path("scenes").get(0).path("models").get(0).path("name").asText());
        assertEquals(2, result.getPlan().path("scenes").get(0).path("models").get(0).path("count").asInt());
        assertEquals("s1", result.getPlan().path("scenes").get(0).path("assignments").get(0).path("scriptId").asText());
    }

    @Test
    void rejectsSelectionBeyondTheSceneQuota() {
        SceneNoticeSaveDTO request = new SceneNoticeSaveDTO();
        request.setScenes(List.of(scene("scene-1", "超量场景", 1, "s1", "s2")));

        BusinessException error = assertThrows(BusinessException.class, () -> service.preview(7, request));

        assertTrue(error.getMessage().contains("超过计划数量"));
    }

    @Test
    void rejectsDuplicateAssignmentsAndForeignScripts() {
        SceneNoticeSaveDTO duplicate = new SceneNoticeSaveDTO();
        duplicate.setScenes(List.of(
            scene("scene-1", "场景一", 5, "s1"),
            scene("scene-2", "场景二", 5, "s1")
        ));
        BusinessException duplicateError = assertThrows(BusinessException.class,
            () -> service.preview(7, duplicate));
        assertTrue(duplicateError.getMessage().contains("不能加入多个场景"));

        SceneNoticeSaveDTO foreign = new SceneNoticeSaveDTO();
        foreign.setScenes(List.of(scene("scene-1", "场景一", 5, "missing")));
        BusinessException foreignError = assertThrows(BusinessException.class,
            () -> service.preview(7, foreign));
        assertTrue(foreignError.getMessage().contains("不存在"));
    }

    @Test
    void requiresAtLeastOneScene() {
        SceneNoticeSaveDTO empty = new SceneNoticeSaveDTO();
        empty.setScenes(List.of());
        BusinessException error = assertThrows(BusinessException.class, () -> service.preview(7, empty));
        assertTrue(error.getMessage().contains("至少设置一个场景"));
    }

    private SceneNoticeSaveDTO.SceneSettingDTO scene(String id, String name, int planned, String... scriptIds) {
        SceneNoticeSaveDTO.SceneSettingDTO scene = new SceneNoticeSaveDTO.SceneSettingDTO();
        scene.setId(id);
        scene.setName(name);
        scene.setPlannedScriptCount(planned);
        scene.setScriptIds(Arrays.asList(scriptIds));
        return scene;
    }
}
