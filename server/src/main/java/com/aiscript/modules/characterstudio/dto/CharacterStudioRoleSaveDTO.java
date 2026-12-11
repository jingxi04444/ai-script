package com.aiscript.modules.characterstudio.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public class CharacterStudioRoleSaveDTO {
    public String sourceResourceId;
    @NotBlank
    @Size(max = 120)
    public String name;
    @Size(max = 2000)
    public String description;
    @Size(max = 2048)
    public String coverUrl;
    public List<Map<String, String>> gallery = new ArrayList<>();
    public List<String> tags = new ArrayList<>();
    public Map<String, Object> look = new LinkedHashMap<>();
    public List<Map<String, Object>> states = new ArrayList<>();
}
