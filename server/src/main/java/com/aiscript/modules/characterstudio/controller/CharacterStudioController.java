package com.aiscript.modules.characterstudio.controller;

import com.aiscript.common.api.R;
import com.aiscript.modules.characterstudio.dto.CharacterStudioPollDTO;
import com.aiscript.modules.characterstudio.dto.CharacterStudioRenderDTO;
import com.aiscript.modules.characterstudio.dto.CharacterStudioRoleSaveDTO;
import com.aiscript.modules.characterstudio.service.CharacterStudioService;
import jakarta.validation.Valid;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/character-studio")
public class CharacterStudioController {
    private final CharacterStudioService service;

    public CharacterStudioController(CharacterStudioService service) {
        this.service = service;
    }

    @GetMapping("/catalog")
    public R<Map<String, Object>> catalog() {
        return R.ok(service.catalog());
    }

    @GetMapping("/roles")
    public R<List<Map<String, Object>>> roles() {
        return R.ok(service.listRoles());
    }

    @PostMapping("/roles")
    public R<Map<String, Object>> createRole(@Valid @RequestBody CharacterStudioRoleSaveDTO dto) {
        return R.ok(service.saveRole(null, dto));
    }

    @PutMapping("/roles/{id}")
    public R<Map<String, Object>> updateRole(@PathVariable Long id, @Valid @RequestBody CharacterStudioRoleSaveDTO dto) {
        return R.ok(service.saveRole(id, dto));
    }

    @DeleteMapping("/roles/{id}")
    public R<Void> deleteRole(@PathVariable Long id) {
        service.deleteRole(id);
        return R.ok();
    }

    @PostMapping("/renders")
    public R<Map<String, Object>> render(@Valid @RequestBody CharacterStudioRenderDTO dto) {
        return R.ok(service.render(dto));
    }

    @PostMapping("/renders/poll")
    public R<Map<String, Object>> poll(@Valid @RequestBody CharacterStudioPollDTO dto) {
        return R.ok(service.poll(dto));
    }
}
