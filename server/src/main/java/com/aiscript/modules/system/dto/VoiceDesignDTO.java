package com.aiscript.modules.system.dto;

import lombok.Data;

@Data
public class VoiceDesignDTO {
    private String providerId;
    private String textPrompt;
    private String text;
    private String displayName;
    private String speakerId;
    private Integer language = 0;
}
