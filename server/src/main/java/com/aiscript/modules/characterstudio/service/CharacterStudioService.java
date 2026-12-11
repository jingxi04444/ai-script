package com.aiscript.modules.characterstudio.service;

import com.aiscript.modules.characterstudio.dto.CharacterStudioPollDTO;
import com.aiscript.modules.characterstudio.dto.CharacterStudioRenderDTO;
import com.aiscript.modules.characterstudio.dto.CharacterStudioRoleSaveDTO;
import java.util.List;
import java.util.Map;

public interface CharacterStudioService {
    Map<String, Object> catalog();

    List<Map<String, Object>> listRoles();

    Map<String, Object> saveRole(Long id, CharacterStudioRoleSaveDTO dto);

    void deleteRole(Long id);

    Map<String, Object> render(CharacterStudioRenderDTO dto);

    Map<String, Object> poll(CharacterStudioPollDTO dto);
}
