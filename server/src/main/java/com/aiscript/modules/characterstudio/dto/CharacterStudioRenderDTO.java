package com.aiscript.modules.characterstudio.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class CharacterStudioRenderDTO {
    public String roleId;
    public String baseImageUrl;
    public String garmentImageUrl;
    public String maskImageUrl;
    public List<String> referenceUrls = new ArrayList<>();
    public Map<String, Object> look = new LinkedHashMap<>();
    public Map<String, Object> options = new LinkedHashMap<>();
    public String mode;
    @Size(max = 4000)
    public String prompt;
    @NotBlank
    public String model;
}
