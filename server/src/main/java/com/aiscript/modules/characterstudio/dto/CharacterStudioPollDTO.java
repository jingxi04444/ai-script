package com.aiscript.modules.characterstudio.dto;

import jakarta.validation.constraints.NotBlank;

public class CharacterStudioPollDTO {
    @NotBlank
    public String providerId;
    @NotBlank
    public String taskId;
}
