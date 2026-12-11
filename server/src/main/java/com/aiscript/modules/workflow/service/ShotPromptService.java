package com.aiscript.modules.workflow.service;

import com.aiscript.common.util.JsonUtils;
import com.aiscript.integration.llm.LlmClient;
import com.aiscript.modules.system.service.PromptRenderService;
import org.springframework.beans.factory.annotation.Autowired;
import java.util.ArrayList;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.springframework.beans.factory.DisposableBean;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.stereotype.Service;
import org.springframework.util.StringUtils;

/** 把镜头与资产交给大模型，合成「分镜提示词」和「视频运动提示词」 */
@Service
public class ShotPromptService implements DisposableBean {
    private static final String SYSTEM_PROMPT = """
        你是商业短视频的分镜师，需要为每个镜头写两段提示词，只输出 JSON 数组，不要解释，不要 Markdown 代码块：
        [{"number":1,"imagePrompt":"...","videoPrompt":"..."}]

        imagePrompt（分镜提示词）必须以脚本的列内容为依据，把下列字段展开成一段画面描述，不得编造脚本里没有的信息：
        景别、运镜（镜头运动方式）、画面描述、台词/旁白、时长、卖点体现。
        展开要求：先写景别与运镜，再写主体动作与表情，然后写画面描述里的环境与陈设，
        需要时带上台词对应的口型或情绪，最后点出该镜头要体现的卖点。
        画面描述较短时，可以基于景别、运镜、台词与参考资产做合理补充（环境陈设、光线方向、人物姿态），
        但不得新增脚本里不存在的角色、卖点或画质术语。成稿不少于 3 句、80 字，句式连贯。
        若卖点为空或为“-”，不要提及卖点；时长只在句末提及一次。
        凡是画面里出现的主体、场景、道具，只要在该镜头的“本镜可用资产”中有对应项，就必须写成 @资产名，
        例如：中景，固定镜头。@面试官 坐在桌后，视线落在 @九号平衡车 上，背景为 @面试间内空场景。
        每个镜头的可用资产互不共享，只能使用该镜头“本镜可用资产”里给出的名称，
        不得使用其他镜头的资产，不得自创、改写或省略 @ 名称；imagePrompt 与 videoPrompt 都必须遵守。

        videoPrompt（视频运动提示词）必须严格按下面的结构输出，用 --- 分隔各段：

        出场角色：
        @角色名，身高/体型描述，外观与服饰要点

        ---

        背景场景：
        @场景名，空间尺寸与陈设要点
        @道具名，尺寸与材质要点

        ---

        参考图使用规则：
        - 角色参考图：只参考此图中的角色形象；不参考角度、构图、姿势、表情；若此参考图是角色多视图，则必须确保角色不能重复出现（除非明确要求角色分身）。
        - 场景参考图：只参考此图中的场景位置、大小、形状、结构关系；不参考角度、构图、多角色站位；氛围、色调、光影、元素风格等根据剧情内容酌情参考；若此参考图是场景多视图或全景多视图，则必须确保场景的空间结构合理，且符合客观逻辑，不允许出现镜像或复制等视觉效果。
        - 道具参考图：只参考此图中的道具大小、形状、结构；不参考角度、构图、位置；若此参考图是道具多视图，则必须确保其与角色、场景的关联符合客观逻辑。特别是书、信、手机、显示器、电脑、门、窗、贴纸、壁画等具有正反面或多角度差异的物品，必须符合正反面逻辑，尽量从多视图中提取适配当前视角的正面、反面或侧面。

        ---

        动作与运镜：
        必须写成 2–3 句连贯描述，不能把表头字段直接罗列。按下面的推进顺序展开：
        第一句写镜头：起幅机位（高度与角度）→ 运动方式（推/拉/摇/移/跟/固定及其速度）→ 落幅构图；
        第二句写人物：起始姿态 → 动作过程（含表情与手部动作）→ 结束状态；
        第三句写节奏与时长：情绪节奏、动作快慢，最后给出时长。

        ---

        约束：
        - 保持角色外观、服饰、产品型号与参考图一致；
        - 不生成多余文字、水印、变形；
        - 画面符合真实物理与透视关系。
        """;

    private final LlmClient llmClient;
        private final ExecutorService executor = Executors.newFixedThreadPool(3);
    private final ConcurrentHashMap<String, Job> jobs = new ConcurrentHashMap<>();

    /** 一次合成任务：分批写入，前端轮询进度 */
    public static final class Job {
        final int total;
        volatile int batches = 1;
        final java.util.concurrent.atomic.AtomicInteger finished = new java.util.concurrent.atomic.AtomicInteger();
        final List<Map<String, Object>> prompts = new java.util.concurrent.CopyOnWriteArrayList<>();
        volatile String status = "running";

        Job(int total) { this.total = total; }
    }

    public String startJob(List<Map<String, Object>> shots, List<Map<String, Object>> assets) {
        String jobId = UUID.randomUUID().toString();
        Job job = new Job(shots == null ? 0 : shots.size());
        jobs.put(jobId, job);
        if (shots == null || shots.isEmpty()) {
            job.status = "done";
            return jobId;
        }
        job.batches = Math.max(1, (shots.size() + BATCH_SIZE - 1) / BATCH_SIZE);
        job.batches = Math.max(1, (shots.size() + BATCH_SIZE - 1) / BATCH_SIZE);
        for (int index = 0; index < shots.size(); index += BATCH_SIZE) {
            List<Map<String, Object>> batch = new ArrayList<>(shots.subList(index, Math.min(index + BATCH_SIZE, shots.size())));
            executor.submit(() -> {
                try {
                    job.prompts.addAll(generateBatch(batch, assets));
                } catch (RuntimeException exception) {
                    job.prompts.addAll(fallback(batch, assets));
                } finally {
                    if (job.finished.incrementAndGet() >= job.batches) {
                        job.status = "done";
                    }
                }
            });
        }
        return jobId;
    }

    public Map<String, Object> jobState(String jobId) {
        Job job = jobs.get(jobId);
        if (job == null) {
            return Map.of("status", "missing", "done", 0, "total", 0, "prompts", List.of());
        }
        List<Map<String, Object>> sorted = new ArrayList<>(job.prompts);
        sorted.sort(java.util.Comparator.comparingInt(row -> row.get("number") instanceof Number value ? value.intValue() : 0));
        return Map.of(
            "status", job.status,
            "done", sorted.size(),
            "total", job.total,
            "prompts", sorted
        );
    }

    @Override
    public void destroy() {
        executor.shutdownNow();
    }


    private final PromptRenderService promptRenderService;

    public ShotPromptService(LlmClient llmClient) {
        this(llmClient, null);
    }

    @Autowired
    public ShotPromptService(LlmClient llmClient, PromptRenderService promptRenderService) {
        this.llmClient = llmClient;
        this.promptRenderService = promptRenderService;
    }

    private static final int BATCH_SIZE = 5;

    public List<Map<String, Object>> generate(List<Map<String, Object>> shots, List<Map<String, Object>> assets) {
        if (shots == null || shots.isEmpty()) {
            return List.of();
        }
        // 分批发给模型，互不阻塞；单批失败只影响该批，其余照常返回
        List<List<Map<String, Object>>> batches = new ArrayList<>();
        for (int index = 0; index < shots.size(); index += BATCH_SIZE) {
            batches.add(shots.subList(index, Math.min(index + BATCH_SIZE, shots.size())));
        }
        List<Map<String, Object>> merged = batches.parallelStream()
            .flatMap(batch -> generateBatch(batch, assets).stream())
            .collect(java.util.stream.Collectors.toList());
        merged.sort(java.util.Comparator.comparingInt(row -> {
            Object number = row.get("number");
            return number instanceof Number value ? value.intValue() : 0;
        }));
        return merged;
    }

    private List<Map<String, Object>> generateBatch(List<Map<String, Object>> shots, List<Map<String, Object>> assets) {
        try {
            String systemPrompt = SYSTEM_PROMPT;
            String userPrompt = buildUserPrompt(shots, assets);
            if (promptRenderService != null) {
                // 提示词模板优先读后台 sys_prompt_template，取不到用代码默认值
                PromptRenderService.RenderedPrompt rendered =
                    promptRenderService.render("shot_prompt", SYSTEM_PROMPT, userPrompt, Map.of());
                systemPrompt = rendered.getSystemPrompt();
                userPrompt = rendered.getUserPrompt();
            }
            String raw = llmClient.chat(systemPrompt, userPrompt);
            List<Map<String, Object>> parsed = parse(raw);
            if (!parsed.isEmpty()) {
                return sanitize(parsed, shots, assets);
            }
        } catch (RuntimeException ignored) {
            // 该批模型不可用时退回模板提示词
        }
        return sanitize(fallback(shots, assets), shots, assets);
    }

    /** 只保留真实资产的 @ 引用；没有资产或资产不存在时去掉 @，避免悬停取不到图 */
    private List<Map<String, Object>> sanitize(
        List<Map<String, Object>> rows,
        List<Map<String, Object>> shots,
        List<Map<String, Object>> assets
    ) {
        Pattern pattern = Pattern.compile("@([^\\s，。、；:：]+)");
        for (Map<String, Object> row : rows) {
            Map<String, Object> shot = shots.stream()
                .filter(item -> String.valueOf(item.get("number")).equals(String.valueOf(row.get("number"))))
                .findFirst()
                .orElse(null);
            List<Map<String, Object>> relevant = relevantAssetsForShot(shot, assets);
            List<String> relevantNames = relevant.stream()
                .map(asset -> String.valueOf(asset.getOrDefault("name", "")))
                .filter(StringUtils::hasText)
                .toList();
            for (String key : List.of("imagePrompt", "videoPrompt")) {
                String text = String.valueOf(row.getOrDefault(key, ""));
                Matcher matcher = pattern.matcher(text);
                StringBuilder builder = new StringBuilder();
                while (matcher.find()) {
                    String name = matcher.group(1);
                    matcher.appendReplacement(builder, Matcher.quoteReplacement(relevantNames.contains(name) ? matcher.group() : name));
                }
                matcher.appendTail(builder);
                String sanitized = builder.toString();
                row.put(key, injectAssetsIntoText(sanitized, relevant));
            }
        }
        return rows;
    }

    /**
     * Put hoverable asset mentions where the corresponding subject appears.
     * Detached "参考资产文件" tails are removed instead of being appended.
     */
    private String injectAssetsIntoText(String value, List<Map<String, Object>> assets) {
        String result = String.valueOf(value == null ? "" : value)
            .replaceAll("(?m)^\\s*参考资产文件：[^\\r\\n]*(?:\\r?\\n)?", "")
            .stripTrailing();
        List<Map<String, Object>> ordered = new ArrayList<>(assets == null ? List.of() : assets);
        ordered.sort((left, right) -> Integer.compare(
            text(right.get("name")).length(),
            text(left.get("name")).length()
        ));
        List<String> assetNames = ordered.stream().map(asset -> text(asset.get("name"))).toList();
        for (Map<String, Object> asset : ordered) {
            String name = text(asset.get("name"));
            if (!StringUtils.hasText(name) || result.contains("@" + name)) continue;
            if (result.contains(name)) {
                result = replaceFirstFreeOccurrence(result, name, "@" + name, assetNames);
                continue;
            }
            String matchingName = matchingNameForAsset(asset, ordered);
            String phrase = longestCommonPhrase(result, matchingName);
            if (isMeaningfulAssetPhrase(asset, phrase, matchingName)) {
                result = replaceFirstFreeOccurrence(result, phrase, "@" + name, assetNames);
            }
        }
        return result;
    }

    private String longestCommonPhrase(String source, String assetName) {
        if (!StringUtils.hasText(source) || !StringUtils.hasText(assetName)) return "";
        String left = source.toLowerCase(java.util.Locale.ROOT);
        String right = assetName.toLowerCase(java.util.Locale.ROOT);
        int[] previous = new int[right.length() + 1];
        String best = "";
        for (int leftIndex = 1; leftIndex <= left.length(); leftIndex += 1) {
            int[] current = new int[right.length() + 1];
            for (int rightIndex = 1; rightIndex <= right.length(); rightIndex += 1) {
                if (left.charAt(leftIndex - 1) != right.charAt(rightIndex - 1)) continue;
                current[rightIndex] = previous[rightIndex - 1] + 1;
                if (current[rightIndex] > best.length()) {
                    best = left.substring(leftIndex - current[rightIndex], leftIndex);
                }
            }
            previous = current;
        }
        String meaningful = normalize(best);
        return meaningful.length() >= 2 && !GENERIC_ASSET_TERMS.contains(meaningful) ? best : "";
    }

    private boolean isMeaningfulAssetPhrase(
        Map<String, Object> asset,
        String phrase,
        String matchingName
    ) {
        if (!StringUtils.hasText(phrase)) return false;
        String name = normalize(matchingName);
        String matched = normalize(phrase);
        if (!StringUtils.hasText(name) || !StringUtils.hasText(matched)) return false;
        if (matched.equals(name)) return true;
        if (matched.length() >= 3) return true;
        return "character".equals(text(asset.get("type"))) || name.endsWith(matched);
    }

    private String matchingNameForAsset(
        Map<String, Object> asset,
        List<Map<String, Object>> assets
    ) {
        String name = text(asset.get("name"));
        return assets.stream()
            .filter(candidate -> candidate != asset)
            .map(candidate -> text(candidate.get("name")))
            .filter(candidate -> StringUtils.hasText(candidate)
                && candidate.length() < name.length()
                && name.startsWith(candidate))
            .max(java.util.Comparator.comparingInt(String::length))
            .map(prefix -> {
                String matchingName = name.substring(prefix.length()).trim();
                return StringUtils.hasText(matchingName) ? matchingName : name;
            })
            .orElse(name);
    }

    private String replaceFirstFreeOccurrence(
        String text,
        String phrase,
        String replacement,
        List<String> assetNames
    ) {
        int from = 0;
        while (from < text.length()) {
            int index = text.indexOf(phrase, from);
            if (index < 0) return text;
            if (!isInsideMention(text, index, assetNames)) {
                return text.substring(0, index) + replacement + text.substring(index + phrase.length());
            }
            from = index + phrase.length();
        }
        return text;
    }

    private boolean isInsideMention(String text, int index, List<String> assetNames) {
        for (String assetName : assetNames) {
            if (!StringUtils.hasText(assetName)) continue;
            String mention = "@" + assetName;
            int from = 0;
            while (from < text.length()) {
                int start = text.indexOf(mention, from);
                if (start < 0) break;
                if (index >= start && index < start + mention.length()) return true;
                from = start + mention.length();
            }
        }
        return false;
    }

    private static String clean(String value) {
        if (value == null) {
            return "";
        }
        return value.replace("**", "")
            .replaceAll("^\\s*(旁白|台词|对白|画面)\\s*[：:]", "")
            .replaceAll("\\s+", " ")
            .trim();
    }

    private static String describeAsset(Map<String, Object> asset) {
        String name = String.valueOf(asset.getOrDefault("name", ""));
        String type = String.valueOf(asset.getOrDefault("type", ""));
        String description = String.valueOf(asset.getOrDefault("description", ""));
        StringBuilder builder = new StringBuilder("@").append(name);
        if (org.springframework.util.StringUtils.hasText(type)) {
            builder.append("（").append(switch (type) {
                case "character" -> "角色";
                case "scene" -> "场景";
                case "prop" -> "道具";
                default -> type;
            }).append("）");
        }
        if (org.springframework.util.StringUtils.hasText(description)) {
            builder.append("：").append(description);
        }
        return builder.toString();
    }

    private String buildUserPrompt(List<Map<String, Object>> shots, List<Map<String, Object>> assets) {
        StringBuilder builder = new StringBuilder("镜头列表：\n");
        for (Map<String, Object> shot : shots) {
            List<Map<String, Object>> relevant = relevantAssetsForShot(shot, assets);
            builder.append("- number=").append(shot.get("number"))
                .append("，画面=").append(clean(String.valueOf(shot.getOrDefault("scene", ""))))
                .append("，景别=").append(shot.getOrDefault("type", ""))
                .append("，时长=").append(shot.getOrDefault("duration", ""))
                .append("，运镜=").append(clean(String.valueOf(shot.getOrDefault("camera", ""))))
                .append("，脚本提示词=").append(clean(String.valueOf(shot.getOrDefault("shotPrompt", ""))))
                .append("，卖点=").append(clean(String.valueOf(shot.getOrDefault("sellingPoint", ""))))
                .append("，旁白=").append(clean(String.valueOf(shot.getOrDefault("line", ""))))
                .append("，本镜可用资产=")
                .append(relevant.isEmpty()
                    ? "无"
                    : relevant.stream().map(ShotPromptService::describeAsset).collect(java.util.stream.Collectors.joining("、")))
                .append('\n');
        }
        return builder.toString();
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> parse(String raw) {
        if (!StringUtils.hasText(raw)) {
            return List.of();
        }
        String text = raw.trim().replace("```json", "").replace("```", "");
        int start = text.indexOf('[');
        int end = text.lastIndexOf(']');
        if (start < 0 || end <= start) {
            return List.of();
        }
        try {
            Object parsed = JsonUtils.fromJson(text.substring(start, end + 1), List.class);
            if (parsed instanceof List<?> list) {
                List<Map<String, Object>> result = new ArrayList<>();
                for (Object item : list) {
                    if (item instanceof Map<?, ?> map) {
                        Map<String, Object> row = new LinkedHashMap<>();
                        map.forEach((key, value) -> row.put(String.valueOf(key), value));
                        if (row.get("imagePrompt") != null) {
                            result.add(row);
                        }
                    }
                }
                return result;
            }
        } catch (RuntimeException ignored) {
            return List.of();
        }
        return List.of();
    }

    private List<Map<String, Object>> fallback(List<Map<String, Object>> shots, List<Map<String, Object>> assets) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map<String, Object> shot : shots) {
            List<Map<String, Object>> relevant = relevantAssetsForShot(shot, assets);
            String characters = relevant.stream()
                .filter(asset -> "character".equals(String.valueOf(asset.get("type"))))
                .map(asset -> "@" + asset.getOrDefault("name", ""))
                .collect(java.util.stream.Collectors.joining("、"));
            String scenes = relevant.stream()
                .filter(asset -> "scene".equals(String.valueOf(asset.get("type"))))
                .map(asset -> "@" + asset.getOrDefault("name", ""))
                .collect(java.util.stream.Collectors.joining("、"));
            String props = relevant.stream()
                .filter(asset -> "prop".equals(String.valueOf(asset.get("type"))))
                .map(asset -> "@" + asset.getOrDefault("name", ""))
                .collect(java.util.stream.Collectors.joining("、"));
            String sceneText = injectAssetsIntoText(
                clean(String.valueOf(shot.getOrDefault("scene", ""))),
                relevant
            );
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("number", shot.get("number"));
            row.put("imagePrompt", "画面主体为" + sceneText + "。景别：" + shot.getOrDefault("type", "中景")
                + "，平视视角"
                + "。环境层次分明，光源来自画面侧前方的柔和自然光，色温偏暖，明暗过渡细腻。"
                + "构图遵循三分法，主体位于视觉交点，视线方向留出呼吸空间，背景适度虚化形成景深。"
                + "整体风格为现代都市 TVC 商业广告，色彩干净通透，电影级质感，高清、真实实拍感。"
                + "约束：产品与角色外观须与参考图一致，不变形，不出现多余文字与水印。");
            row.put("videoPrompt", "出场角色：\n" + firstText(characters, "无明确角色")
                + "\n\n---\n\n背景场景：\n"
                + firstText((scenes + "\n" + props).trim(), "按画面描述保持环境一致")
                + "\n\n---\n\n动作与运镜：\n镜头" + shot.getOrDefault("number", "") + "："
                + sceneText
                + "。缓慢推近，人物动作自然，节奏平稳，时长" + shot.getOrDefault("duration", "") + "。"
                + "\n\n---\n\n参考图使用规则："
                + "\n- 角色参考图：只参考此图中的角色形象；不参考角度、构图、姿势、表情；若此参考图是角色多视图，则必须确保角色不能重复出现（除非明确要求角色分身）。"
                + "\n- 场景参考图：只参考此图中的场景位置、大小、形状、结构关系；不参考角度、构图、多角色站位；氛围、色调、光影、元素风格等根据剧情内容酌情参考；若此参考图是场景多视图或全景多视图，则必须确保场景的空间结构合理，且符合客观逻辑，不允许出现镜像或复制等视觉效果。"
                + "\n- 道具参考图：只参考此图中的道具大小、形状、结构；不参考角度、构图、位置；若此参考图是道具多视图，则必须确保其与角色、场景的关联符合客观逻辑。特别是书、信、手机、显示器、电脑、门、窗、贴纸、壁画等具有正反面或多角度差异的物品，必须符合正反面逻辑，尽量从多视图中提取适配当前视角的正面、反面或侧面。");
            result.add(row);
        }
        return result;
    }

    private List<Map<String, Object>> relevantAssetsForShot(
        Map<String, Object> shot,
        List<Map<String, Object>> assets
    ) {
        if (shot == null || assets == null || assets.isEmpty()) return List.of();
        String text = normalize(String.join(" ",
            text(shot.get("scene")),
            text(shot.get("type")),
            text(shot.get("camera")),
            text(shot.get("shotPrompt"))
        ));
        if (!StringUtils.hasText(text)) return List.of();
        List<Map.Entry<Map<String, Object>, Integer>> scored = assets.stream()
            .map(asset -> Map.entry(asset, assetRelevance(text, asset, assets)))
            .filter(entry -> entry.getValue() > 0)
            .toList();
        List<Map<String, Object>> selected = new ArrayList<>();
        for (String type : List.of("character", "scene", "prop")) {
            int limit = "prop".equals(type) ? 4 : 3;
            scored.stream()
                .filter(entry -> type.equals(String.valueOf(entry.getKey().get("type"))))
                .sorted((left, right) -> Integer.compare(right.getValue(), left.getValue()))
                .limit(limit)
                .map(Map.Entry::getKey)
                .forEach(selected::add);
        }
        return selected;
    }

    private int assetRelevance(
        String shotText,
        Map<String, Object> asset,
        List<Map<String, Object>> assets
    ) {
        String matchingName = matchingNameForAsset(asset, assets);
        String name = normalize(matchingName);
        if (!StringUtils.hasText(name)) return 0;
        if (shotText.contains(name)) return 100 + name.length();
        String phrase = longestCommonPhrase(shotText, matchingName);
        return isMeaningfulAssetPhrase(asset, phrase, matchingName)
            ? normalize(phrase).length() * 10
            : 0;
    }

    private static final java.util.Set<String> GENERIC_ASSET_TERMS = java.util.Set.of(
        "角色", "人物", "场景", "道具", "产品", "主场", "素材", "参考", "图片", "视频"
    );

    private String normalize(String value) {
        return value == null ? "" : value.toLowerCase(java.util.Locale.ROOT)
            .replaceAll("[\\s·,，。；;:：/\\\\|()\\[\\]{}<>《》\"'“”‘’_-]+", "");
    }

    private String text(Object value) {
        return value == null ? "" : String.valueOf(value).trim();
    }

    private String firstText(String value, String fallback) {
        return StringUtils.hasText(value) ? value : fallback;
    }
}
