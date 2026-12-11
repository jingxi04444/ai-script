package com.aiscript.modules.system.dto;

import lombok.Data;

@Data
public class VoiceCloneDTO {
    private String providerId;
    private String objectKey;
    private String sampleText;
    private String demoText;
    private String displayName;
    private String speakerId;
    private Integer language = 0;
}
