package com.aiscript.modules.characterstudio.entity;

import com.aiscript.common.model.LongTenantBaseEntity;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.Data;
import lombok.EqualsAndHashCode;

@Data
@EqualsAndHashCode(callSuper = true)
@TableName("ai_character_studio_role")
public class AiCharacterStudioRole extends LongTenantBaseEntity {
    private Long userId;
    private Long sourceResourceId;
    private String name;
    private String description;
    private String coverUrl;
    private String galleryJson;
    private String tagsJson;
    private String lookJson;
    private String statesJson;
    private Integer version;
    private Integer status;
}
