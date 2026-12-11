package com.aiscript.modules.system.dto;

import lombok.Data;

@Data
public class VoicePreviewDTO {
    private String providerId;
    private String resourceId;
    private String speakerId;
    private String displayName;
    private String model;
    private String text;
}
