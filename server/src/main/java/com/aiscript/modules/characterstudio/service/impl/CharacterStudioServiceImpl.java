package com.aiscript.modules.characterstudio.service.impl;

import com.aiscript.common.api.ResultCode;
import com.aiscript.common.exception.BusinessException;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.framework.tenant.TenantContext;
import com.aiscript.integration.image.ComfyUiCharacterStudioClient;
import com.aiscript.integration.image.ImageGenerationClient;
import com.aiscript.integration.provider.AsyncProviderJobClient;
import com.aiscript.modules.characterstudio.dto.CharacterStudioPollDTO;
import com.aiscript.modules.characterstudio.dto.CharacterStudioRenderDTO;
import com.aiscript.modules.characterstudio.dto.CharacterStudioRoleSaveDTO;
import com.aiscript.modules.characterstudio.entity.AiCharacterStudioRole;
import com.aiscript.modules.characterstudio.mapper.AiCharacterStudioRoleMapper;
import com.aiscript.modules.characterstudio.service.CharacterStudioService;
import com.aiscript.modules.system.entity.SysApiProviderConfig;
import com.aiscript.modules.system.service.ProviderConfigService;
import com.aiscript.security.LoginUser;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

@Service
public class CharacterStudioServiceImpl implements CharacterStudioService {
    private static final int DEFAULT_TENANT_ID = 1;
    private static final List<String> OUTFIT_CATEGORIES = List.of(
        "现代", "都市通勤", "国潮", "民国", "仙侠", "科幻", "民族", "儿童"
    );
    private static final List<Map<String, Object>> CLOTHING = List.of(
        clothing("便装", "现代", "#d8d1c4"),
        clothing("家居服", "现代", "#c9c2b6"),
        clothing("休闲装", "现代", "#8d9b9b"),
        clothing("街头潮服", "现代", "#4b4c50"),
        clothing("运动装", "现代", "#6d8790"),
        clothing("连衣裙", "现代", "#b98f87"),
        clothing("夹克", "现代", "#4d5b62"),
        clothing("晚礼服", "现代", "#716b78"),
        clothing("婚纱", "现代", "#e3ddd6"),
        clothing("西式礼服", "现代", "#2f3439"),
        clothing("法式复古", "现代", "#a98d85"),
        clothing("通勤装", "都市通勤", "#384a55"),
        clothing("职业西装", "都市通勤", "#343d45"),
        clothing("利落西装", "都市通勤", "#292e33"),
        clothing("制服", "都市通勤", "#46525e"),
        clothing("军装", "都市通勤", "#565b4e"),
        clothing("JK制服", "都市通勤", "#516984"),
        clothing("燕尾服", "都市通勤", "#24272c"),
        clothing("国潮上衣", "国潮", "#9a4b3e"),
        clothing("新中式套装", "国潮", "#333b31"),
        clothing("长衫", "国潮", "#5a574c"),
        clothing("圆领袍", "国潮", "#6c4e3e"),
        clothing("大袖衫", "国潮", "#b0aa9c"),
        clothing("改良旗袍", "国潮", "#714a4e"),
        clothing("民国旗袍", "民国", "#667b62"),
        clothing("学生裙装", "民国", "#485e78"),
        clothing("学生装", "民国", "#53657a"),
        clothing("旗袍", "民国", "#765267"),
        clothing("仙侠长袍", "仙侠", "#e5e4df"),
        clothing("轻纱礼服", "仙侠", "#c9d0d2"),
        clothing("仙服", "仙侠", "#dad9d2"),
        clothing("羽衣", "仙侠", "#c6cbd0"),
        clothing("道袍", "仙侠", "#727b6b"),
        clothing("法袍", "仙侠", "#584e67"),
        clothing("未来机能服", "科幻", "#4a5354"),
        clothing("赛博夹克", "科幻", "#6d3f3f"),
        clothing("机能装", "科幻", "#3f4a4d"),
        clothing("战甲", "科幻", "#596066"),
        clothing("民族织锦", "民族", "#765a3b"),
        clothing("刺绣长袍", "民族", "#453c31"),
        clothing("苗族服饰", "民族", "#4f6571"),
        clothing("蒙古族服饰", "民族", "#6a5a3e"),
        clothing("藏族服饰", "民族", "#744b3b"),
        clothing("游牧风", "民族", "#796e5c"),
        clothing("儿童套装", "儿童", "#7d8fa8"),
        clothing("学院制服", "儿童", "#465c7c"),
        clothing("童装", "儿童", "#8c789e"),
        clothing("儿童校服", "儿童", "#5d7380")
    );
    private static final List<String> HAIRSTYLES = List.of(
        "长发", "长直发", "大波浪", "波波头", "短波波头", "齐肩短发",
        "齐肩中短发", "齐耳学生短发", "高马尾", "低马尾", "双马尾",
        "丸子头", "半扎发", "中分", "空气刘海", "齐刘海", "编发",
        "卷发", "发带束发", "公主辫", "小辫", "脏辫", "手推波",
        "油头", "背头", "油亮背头", "寸头", "短碎发", "男童寸头",
        "花冠", "头饰一体发型", "机械配饰发型", "飞仙髻", "高髻",
        "双环髻", "堕马髻", "灵蛇髻", "将军高冠束发", "少年垂髻",
        "书生束发", "男道髻", "女冠道髻", "民族辫发", "编绳发",
        "超长飘发", "散发", "垂发", "半束"
    );
    private static final List<String> HAIR_COLORS = List.of(
        "黑色", "深棕", "栗色", "浅棕", "奶茶", "亚麻", "银灰", "灰蓝", "白色"
    );
    private static final List<String> MAKEUP_STYLES = List.of(
        "素颜", "裸妆", "日常淡妆", "韩系妆", "国潮妆", "混血妆",
        "混血感妆", "冷艳妆", "立体妆", "甜美妆", "桃花氛围妆", "复古红唇妆",
        "烟熏妆", "舞台浓妆", "金属幻彩妆", "男士精修", "儿童无妆", "老年妆",
        "伤妆", "生病妆", "丧尸妆", "鬼妆/尸妆", "戏曲生妆", "戏曲旦妆",
        "民国妆", "明素妆", "清旗妆", "秦汉红妆", "秦汉白妆", "唐飞霞妆",
        "唐花钿妆", "唐桃花妆", "唐三白妆", "唐酒晕妆", "宋珍珠花钿妆",
        "魏晋晓霞妆", "魏晋额黄妆", "魏晋梅花妆"
    );
    private static final List<String> LIP_COLORS = List.of(
        "#5c1722", "#7a2633", "#a0414f", "#b9606b", "#c98088",
        "#d99b9c", "#b87566", "#9a5a52", "#cab3a6", "#653f3f"
    );
    private static final List<String> ACCESSORIES = List.of(
        "无", "耳饰", "眼镜", "帽子", "项链", "发饰", "手套", "披肩"
    );
    private static final Map<String, List<String>> FACE_RETOUCH = orderedMap(
        "皮肤", List.of("质感磨皮", "AI 美颜（脸部）", "皮肤纹理（脸部）", "皮肤透亮", "皮肤红润", "皮肤美白", "祛斑祛痘", "祛黑眼圈"),
        "眼睛", List.of("眼睛大小", "眼宽", "眼高", "眼距", "眼睛倾斜", "开眼角", "亮眼", "眼神光程度"),
        "眉毛", List.of("眉毛间距", "眉毛上下", "眉峰", "眉毛粗细", "眉毛倾斜", "眉毛增强"),
        "嘴唇", List.of("嘴巴上下", "嘴巴宽度", "嘴巴倾斜", "嘴巴大小", "嘴角调整", "丰上唇", "丰下唇", "丰唇", "祛唇纹", "唇妆增强"),
        "鼻子", List.of("山根", "鼻梁", "鼻尖", "鼻子长短", "鼻子大小", "鼻翼"),
        "脸部", List.of("额头", "V 脸", "脸部轮廓流畅", "小脸", "脸部宽度", "下巴高度", "下颌", "颧骨", "太阳穴", "中庭", "下庭", "人中"),
        "妆造", List.of("妆容强度", "眼影浓度", "腮红浓度", "口红浓度")
    );
    private static final List<String> FEATURES = List.of(
        "痣", "疤痕·深", "疤痕·浅", "全脸雀斑", "脸颊雀斑", "纹身"
    );
    private static final List<String> BODY_RETOUCH = List.of(
        "AI 增高", "驼背", "长腿", "直角肩", "小头", "丰胸", "瘦身",
        "瘦肚子", "瘦手臂", "美臀", "瘦腿", "美腰", "瘦脖子", "天鹅颈",
        "肩膀宽度", "全身美型"
    );

    private final AiCharacterStudioRoleMapper roleMapper;
    private final ImageGenerationClient imageGenerationClient;
    private final ComfyUiCharacterStudioClient comfyUiCharacterStudioClient;
    private final AsyncProviderJobClient asyncProviderJobClient;
    private final ProviderConfigService providerConfigService;

    public CharacterStudioServiceImpl(
        AiCharacterStudioRoleMapper roleMapper,
        ImageGenerationClient imageGenerationClient,
        ComfyUiCharacterStudioClient comfyUiCharacterStudioClient,
        AsyncProviderJobClient asyncProviderJobClient,
        ProviderConfigService providerConfigService
    ) {
        this.roleMapper = roleMapper;
        this.imageGenerationClient = imageGenerationClient;
        this.comfyUiCharacterStudioClient = comfyUiCharacterStudioClient;
        this.asyncProviderJobClient = asyncProviderJobClient;
        this.providerConfigService = providerConfigService;
    }

    @Override
    public Map<String, Object> catalog() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("clothingCategories", OUTFIT_CATEGORIES);
        result.put("clothing", CLOTHING);
        result.put("hairstyles", HAIRSTYLES);
        result.put("hairColors", HAIR_COLORS);
        result.put("makeupStyles", MAKEUP_STYLES);
        result.put("lipColors", LIP_COLORS);
        result.put("accessories", ACCESSORIES);
        result.put("faceRetouch", FACE_RETOUCH);
        result.put("features", FEATURES);
        result.put("bodyRetouch", BODY_RETOUCH);
        return result;
    }

    @Override
    public List<Map<String, Object>> listRoles() {
        LoginUser user = currentUser();
        return roleMapper.selectList(new LambdaQueryWrapper<AiCharacterStudioRole>()
                .eq(AiCharacterStudioRole::getTenantId, currentTenantId())
                .eq(AiCharacterStudioRole::getUserId, user.getUserId().longValue())
                .eq(AiCharacterStudioRole::getStatus, 1)
                .orderByDesc(AiCharacterStudioRole::getUpdateTime))
            .stream()
            .map(this::toVO)
            .toList();
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public Map<String, Object> saveRole(Long id, CharacterStudioRoleSaveDTO dto) {
        LoginUser user = currentUser();
        AiCharacterStudioRole entity = id == null ? new AiCharacterStudioRole() : ownedRole(id);
        if (id == null) {
            entity.setTenantId(currentTenantId());
            entity.setUserId(user.getUserId().longValue());
            entity.setVersion(1);
            entity.setStatus(1);
        } else {
            entity.setVersion(entity.getVersion() == null ? 2 : entity.getVersion() + 1);
        }
        entity.setSourceResourceId(parseLong(dto.sourceResourceId));
        entity.setName(dto.name.trim());
        entity.setDescription(trimTo(dto.description, 2000));
        entity.setCoverUrl(trimTo(dto.coverUrl, 2048));
        entity.setGalleryJson(JsonUtils.toJson(boundGallery(dto.gallery)));
        entity.setTagsJson(JsonUtils.toJson(boundStrings(dto.tags, 20, 80)));
        entity.setLookJson(JsonUtils.toJson(dto.look == null ? Map.of() : dto.look));
        entity.setStatesJson(JsonUtils.toJson(boundStates(dto.states)));
        if (id == null) {
            roleMapper.insert(entity);
        } else {
            roleMapper.updateById(entity);
        }
        return toVO(entity);
    }

    @Override
    public void deleteRole(Long id) {
        AiCharacterStudioRole entity = ownedRole(id);
        roleMapper.deleteById(entity.getId());
    }

    @Override
    public Map<String, Object> render(CharacterStudioRenderDTO dto) {
        currentUser();
        if (!StringUtils.hasText(dto.model)) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "请选择图片生成模型");
        }
        List<String> references = new ArrayList<>();
        addUrl(references, dto.baseImageUrl);
        addUrl(references, dto.garmentImageUrl);
        if (dto.referenceUrls != null) {
            dto.referenceUrls.forEach(url -> addUrl(references, url));
        }
        if (StringUtils.hasText(dto.roleId)) {
            AiCharacterStudioRole role = ownedRole(parseLong(dto.roleId));
            List<Map<String, String>> gallery = gallery(role.getGalleryJson());
            gallery.stream().map(item -> item.get("url")).forEach(url -> addUrl(references, url));
        }
        String mode = StringUtils.hasText(dto.mode) ? dto.mode : "styling";
        if (references.isEmpty() && Set.of("outfit", "face", "body").contains(mode)) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "角色缺少可用于换装或修图的参考图");
        }
        Map<String, Object> options = new LinkedHashMap<>();
        if (dto.options != null) options.putAll(dto.options);
        options.putIfAbsent("model", dto.model);
        options.putIfAbsent("aspectRatio", "9:16");
        options.putIfAbsent("quality", "高画质");
        options.putIfAbsent("resolution", "2K");
        options.putIfAbsent("count", 1);
        if ("outfit".equals(mode)) {
            options.put("aspectRatio", "9:16");
            if (dto.model.toLowerCase(Locale.ROOT).startsWith("doubao-seedream-5-0-")) {
                // Override the catalog defaults, which otherwise send 1K and append 16:9 to the prompt.
                String portraitSize = "1152x2048";
                options.put("size", portraitSize);
                Map<String, Object> modelParams = new LinkedHashMap<>();
                if (options.get("modelParams") instanceof Map<?, ?> configured) {
                    configured.forEach((key, value) -> modelParams.put(String.valueOf(key), value));
                }
                modelParams.put("size", portraitSize);
                modelParams.put("aspect_ratio", "9:16");
                options.put("modelParams", modelParams);
            }
        }
        String prompt = renderPrompt(dto);
        Map<String, Object> output = comfyUiCharacterStudioClient.supports(dto.model)
            ? comfyUiCharacterStudioClient.submit(dto, prompt, options)
            : imageGenerationClient.generate(prompt, references.stream().distinct().toList(), options);
        Map<String, Object> result = new LinkedHashMap<>(output);
        result.put("mode", mode);
        return result;
    }

    @Override
    public Map<String, Object> poll(CharacterStudioPollDTO dto) {
        currentUser();
        SysApiProviderConfig provider;
        try {
            provider = providerConfigService.getEnabled(Integer.valueOf(dto.providerId));
        } catch (NumberFormatException exception) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "Provider ID 格式不正确");
        }
        if (provider == null || !Set.of("image", "vision").contains(provider.getProviderType())) {
            throw new BusinessException(ResultCode.NOT_FOUND, "图片生成 Provider 不存在或已停用");
        }
        Map<String, Object> config = JsonUtils.toMap(provider.getConfigJson());
        if ("comfyui".equalsIgnoreCase(provider.getPlatform())
            || "comfyui".equalsIgnoreCase(String.valueOf(config.get("engine")))) {
            return comfyUiCharacterStudioClient.poll(provider, dto.taskId);
        }
        return asyncProviderJobClient.poll(provider, dto.taskId);
    }

    private AiCharacterStudioRole ownedRole(Long id) {
        LoginUser user = currentUser();
        AiCharacterStudioRole entity = roleMapper.selectOne(new LambdaQueryWrapper<AiCharacterStudioRole>()
            .eq(AiCharacterStudioRole::getId, id)
            .eq(AiCharacterStudioRole::getTenantId, currentTenantId())
            .eq(AiCharacterStudioRole::getUserId, user.getUserId().longValue())
            .eq(AiCharacterStudioRole::getStatus, 1)
            .last("LIMIT 1"));
        if (entity == null) throw new BusinessException(ResultCode.NOT_FOUND, "角色不存在或无权访问");
        return entity;
    }

    private Map<String, Object> toVO(AiCharacterStudioRole entity) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("id", String.valueOf(entity.getId()));
        result.put("sourceResourceId", entity.getSourceResourceId() == null ? null : String.valueOf(entity.getSourceResourceId()));
        result.put("name", entity.getName());
        result.put("description", entity.getDescription());
        result.put("coverUrl", entity.getCoverUrl());
        result.put("gallery", gallery(entity.getGalleryJson()));
        result.put("tags", strings(entity.getTagsJson()));
        result.put("look", JsonUtils.toMap(entity.getLookJson()));
        result.put("states", maps(entity.getStatesJson()));
        result.put("version", entity.getVersion());
        result.put("createTime", entity.getCreateTime());
        result.put("updateTime", entity.getUpdateTime());
        return result;
    }

    private String renderPrompt(CharacterStudioRenderDTO dto) {
        StringBuilder prompt = new StringBuilder();
        String mode = dto.mode == null ? "styling" : dto.mode;
        prompt.append(switch (mode) {
            case "character" -> "根据文字描述创建一名全新角色，输出完整、统一、可复用的角色设定。";
            case "outfit" -> "保持人物身份、五官、发型和身材不变，仅更换服装、鞋履和配饰。"
                + "服装参考图中有鞋履时，人物双脚穿同款鞋，保留鞋型、颜色、鞋面、鞋底和扣带等细节。"
                + "鞋子穿在对应脚上，画面中不要另外摆放鞋子。"
                + "服装参考图和用户要求都没有指定鞋履时，保留原角色的鞋履。";
            case "face" -> "保持人物身份、身形、服装和背景不变，只精修脸部轮廓、五官和皮肤质感。";
            case "body" -> "保持人物身份、五官、发型和服装不变，仅调整身材比例与体型。";
            default -> "保持人物身份一致，按角色造型参数生成新的角色设定图。";
        });
        if (dto.look != null && !dto.look.isEmpty()) {
            prompt.append("\n造型与精修参数：").append(JsonUtils.toJson(dto.look));
        }
        if (StringUtils.hasText(dto.prompt)) prompt.append("\n用户要求：").append(dto.prompt.trim());
        if ("outfit".equals(mode)) {
            prompt.append("\n输出 9:16 竖版单人全身角色图。人物从头顶到鞋底完整入镜，完整展示双手、裤脚或裙摆和穿鞋后的双脚，头顶和鞋底都留出空白。保持人物正面站姿，背景干净，不添加文字、水印或多余人物。");
        } else {
            prompt.append("\n请输出单人正面全身或半身角色图，干净背景，不添加文字、水印和多余人物。");
        }
        return prompt.toString();
    }

    private List<Map<String, String>> boundGallery(List<Map<String, String>> gallery) {
        if (gallery == null) return List.of();
        return gallery.stream().filter(item -> item != null && StringUtils.hasText(item.get("url")))
            .limit(12).toList();
    }

    private List<Map<String, Object>> boundStates(List<Map<String, Object>> states) {
        return states == null ? List.of() : states.stream().filter(item -> item != null).limit(20).toList();
    }

    private List<String> boundStrings(List<String> values, int maxItems, int maxLength) {
        if (values == null) return List.of();
        return values.stream().filter(StringUtils::hasText)
            .map(value -> trimTo(value, maxLength)).distinct().limit(maxItems).toList();
    }

    private List<Map<String, String>> gallery(String json) {
        Object value = JsonUtils.fromJson(json, Object.class);
        if (!(value instanceof List<?> list)) return List.of();
        return list.stream().filter(Map.class::isInstance).limit(12).map(item -> {
            Map<?, ?> map = (Map<?, ?>) item;
            Map<String, String> result = new LinkedHashMap<>();
            result.put("label", map.get("label") == null ? "角色参考" : String.valueOf(map.get("label")));
            result.put("url", map.get("url") == null ? "" : String.valueOf(map.get("url")));
            return result;
        }).filter(item -> StringUtils.hasText(item.get("url"))).toList();
    }

    private List<String> strings(String json) {
        Object value = JsonUtils.fromJson(json, Object.class);
        if (!(value instanceof List<?> list)) return List.of();
        return list.stream().filter(String.class::isInstance).map(String.class::cast).toList();
    }

    private List<Map<String, Object>> maps(String json) {
        Object value = JsonUtils.fromJson(json, Object.class);
        if (!(value instanceof List<?> list)) return List.of();
        return list.stream().filter(Map.class::isInstance).map(item -> {
            @SuppressWarnings("unchecked")
            Map<String, Object> map = (Map<String, Object>) item;
            return map;
        }).toList();
    }

    private void addUrl(List<String> urls, String url) {
        if (!StringUtils.hasText(url)) return;
        String value = url.trim();
        if (value.startsWith("/") && !value.startsWith("//") || value.matches("https?://\\S+")) {
            urls.add(value);
        }
    }

    private LoginUser currentUser() {
        var authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !(authentication.getPrincipal() instanceof LoginUser user)) {
            throw new BusinessException(ResultCode.UNAUTHORIZED, "请先登录");
        }
        return user;
    }

    private int currentTenantId() {
        Integer tenantId = TenantContext.getTenantId();
        return tenantId == null ? DEFAULT_TENANT_ID : tenantId;
    }

    private Long parseLong(String value) {
        if (!StringUtils.hasText(value)) return null;
        try {
            return Long.valueOf(value.trim());
        } catch (NumberFormatException exception) {
            throw new BusinessException(ResultCode.PARAM_ERROR, "资源 ID 格式不正确");
        }
    }

    private String trimTo(String value, int max) {
        if (value == null) return "";
        String trimmed = value.trim();
        return trimmed.length() <= max ? trimmed : trimmed.substring(0, max);
    }

    private static Map<String, Object> clothing(String name, String category, String tone) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("name", name);
        item.put("category", category);
        item.put("tone", tone);
        return item;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, List<String>> orderedMap(Object... entries) {
        Map<String, List<String>> result = new LinkedHashMap<>();
        for (int index = 0; index + 1 < entries.length; index += 2) {
            result.put((String) entries[index], (List<String>) entries[index + 1]);
        }
        return result;
    }
}
