package com.aiscript.modules.workflow.dto;

import java.util.List;
import java.util.Map;
import lombok.Data;

@Data
public class SceneNoticeSaveDTO {
    private List<SceneSettingDTO> scenes;
    private String shootDate;
    private String coordinator;
    private String photographer;
    private String actor;

    /**
     * Legacy fields retained so drafts written before explicit script selection still deserialize.
     * New clients only send {@link #scenes}.
     */
    @Deprecated
    private Integer perSceneCap;
    @Deprecated
    private Integer sceneCount;
    @Deprecated
    private List<ManualModelDTO> manualModels;
    @Deprecated
    private Map<String, Integer> aiImageCounts;
    @Deprecated
    private Map<String, String> rowNotes;

    @Data
    public static class SceneSettingDTO {
        private String id;
        private String name;
        private String imageUrl;
        private String note;
        private Integer plannedScriptCount;
        private List<String> scriptIds;
    }

    @Data
    public static class ManualModelDTO {
        private String id;
        private String name;
        private Integer targetCount;
    }
}
