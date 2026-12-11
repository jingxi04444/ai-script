package com.aiscript.modules.system.controller;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.aiscript.common.exception.GlobalExceptionHandler;
import com.aiscript.framework.storage.StorageClient;
import com.aiscript.modules.system.entity.SysCreativeResource;
import com.aiscript.modules.system.dto.VoicePreviewDTO;
import com.aiscript.modules.system.mapper.SysCreativeResourceMapper;
import com.aiscript.modules.system.service.impl.CreativeResourceServiceImpl;
import com.aiscript.modules.system.service.VoiceProfileService;
import com.aiscript.security.LoginUser;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class CreativeResourceControllerTest {
    private SysCreativeResourceMapper mapper;
    private VoiceProfileService voiceProfileService;
    private StorageClient storage;
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        mapper = mock(SysCreativeResourceMapper.class);
        voiceProfileService = mock(VoiceProfileService.class);
        storage = mock(StorageClient.class);
        var service = new CreativeResourceServiceImpl(mapper, new ObjectMapper(), storage);
        mvc = MockMvcBuilders.standaloneSetup(
                new CreativeResourceController(service, voiceProfileService),
                new AdminCreativeResourceController(service)
            )
            .setControllerAdvice(new GlobalExceptionHandler()).build();
        var user = LoginUser.builder().userId(8).userType("front").build();
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(user, null, List.of()));
    }

    @AfterEach
    void clear() { SecurityContextHolder.clearContext(); }

    @Test
    void frontAccountCannotReadOrMutateAdminCatalogEvenWithoutSecurityFilter() throws Exception {
        mvc.perform(get("/api/admin/creative-resources")).andExpect(jsonPath("$.code").value(40300));
        mvc.perform(post("/api/admin/creative-resources").contentType(MediaType.APPLICATION_JSON).content("{}"))
            .andExpect(jsonPath("$.code").value(40300));
        mvc.perform(put("/api/admin/creative-resources/1").contentType(MediaType.APPLICATION_JSON).content("{}"))
            .andExpect(jsonPath("$.code").value(40300));
        mvc.perform(delete("/api/admin/creative-resources/1")).andExpect(jsonPath("$.code").value(40300));
        verifyNoInteractions(mapper);
    }

    @Test
    void detailUsesUnifiedEnvelopeAndStringLongId() throws Exception {
        var resource = new SysCreativeResource(); resource.setId(9007199254740993L); resource.setStatus("published"); resource.setName("角色");
        when(mapper.selectById(9007199254740993L)).thenReturn(resource);
        mvc.perform(get("/api/creative-resources/9007199254740993"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.code").value(0))
            .andExpect(jsonPath("$.data.id").isString()).andExpect(jsonPath("$.data.id").value("9007199254740993"))
            .andExpect(jsonPath("$.data.gallery").isArray()).andExpect(jsonPath("$.data.tags").isArray());
    }

    @Test
    @SuppressWarnings("unchecked")
    void pageReturnsStandardShapeAndRejectsOversizedPagination() throws Exception {
        when(mapper.selectPage(any(Page.class), any())).thenAnswer(invocation -> invocation.getArgument(0));
        mvc.perform(get("/api/creative-resources").param("page", "2").param("pageSize", "12").param("type", "style").param("status", "draft"))
            .andExpect(jsonPath("$.code").value(0)).andExpect(jsonPath("$.data.page").value(2))
            .andExpect(jsonPath("$.data.pageSize").value(12)).andExpect(jsonPath("$.data.total").value(0))
            .andExpect(jsonPath("$.data.pages").value(0)).andExpect(jsonPath("$.data.list").isArray());
        mvc.perform(get("/api/creative-resources").param("pageSize", "201")).andExpect(jsonPath("$.code").value(40000));
    }

    @Test
    void outfitUploadRequiresAdministratorAndChecksImageType() throws Exception {
        byte[] image = {(byte) 0x89, 'P', 'N', 'G', '\r', '\n', 0x1a, '\n'};
        var file = new MockMultipartFile("file", "服装.png", "image/png", image);
        String path = "/api/admin/creative-resources/outfits/image";
        mvc.perform(multipart(path).file(file)).andExpect(jsonPath("$.code").value(40300));
        verifyNoInteractions(storage);

        var admin = LoginUser.builder().userId(9).userType("admin").build();
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(admin, null, List.of()));
        mvc.perform(multipart(path).file(new MockMultipartFile("file", "bad.png", "image/png", "not an image".getBytes())))
            .andExpect(jsonPath("$.code").value(40000));
        verifyNoInteractions(storage);

        when(storage.putObject(anyString(), any(), eq((long) image.length), eq("image/png"))).thenReturn("outfit.png");
        when(storage.presignedUrl("outfit.png")).thenReturn("/uploads/outfit.png");
        mvc.perform(multipart(path).file(file))
            .andExpect(jsonPath("$.code").value(0))
            .andExpect(jsonPath("$.data.url").value("/uploads/outfit.png"));
    }

    @Test
    void outfitCanBePublishedWithoutPromptAndRejectsUnknownClassification() throws Exception {
        var admin = LoginUser.builder().userId(9).userType("admin").build();
        SecurityContextHolder.getContext().setAuthentication(new UsernamePasswordAuthenticationToken(admin, null, List.of()));
        when(mapper.findReservedCode("outfit-test")).thenReturn(null);
        when(mapper.insert(any(SysCreativeResource.class))).thenAnswer(call -> {
            call.<SysCreativeResource>getArgument(0).setId(123L);
            return 1;
        });

        String payload = """
            {
              "code": "outfit-test", "type": "outfit", "name": "儿童夹克",
              "category": "儿童男", "status": "published",
              "coverUrl": "/uploads/creative-resources/jacket.png",
              "licenseNote": "测试用素材"
            }
            """;
        mvc.perform(post("/api/admin/creative-resources").contentType(MediaType.APPLICATION_JSON).content(payload))
            .andExpect(jsonPath("$.code").value(0))
            .andExpect(jsonPath("$.data.type").value("outfit"))
            .andExpect(jsonPath("$.data.category").value("儿童男"));
        mvc.perform(post("/api/admin/creative-resources").contentType(MediaType.APPLICATION_JSON)
                .content(payload.replace("儿童男", "未识别的分类")))
            .andExpect(jsonPath("$.code").value(40000));
        verify(mapper, times(1)).insert(any(SysCreativeResource.class));
    }

    @Test
    void providerVoicePreviewReturnsAudioUrl() throws Exception {
        when(voiceProfileService.previewProviderVoice(any(VoicePreviewDTO.class)))
            .thenReturn(java.util.Map.of("assetUrl", "/uploads/tts/preview.mp3"));

        mvc.perform(post("/api/creative-resources/voices/preview")
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {
                      "providerId": "8",
                      "resourceId": "seed-tts-2.0",
                      "speakerId": "zh_female_shuangkuaisisi_uranus_bigtts",
                      "displayName": "爽快思思 2.0",
                      "text": "你好"
                    }
                    """))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.code").value(0))
            .andExpect(jsonPath("$.data.assetUrl").value("/uploads/tts/preview.mp3"));

        verify(voiceProfileService).previewProviderVoice(any(VoicePreviewDTO.class));
    }
}
