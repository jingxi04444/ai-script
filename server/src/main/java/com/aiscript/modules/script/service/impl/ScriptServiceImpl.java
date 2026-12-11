package com.aiscript.modules.script.service.impl;

import com.aiscript.common.api.PageResult;
import com.aiscript.common.api.ResultCode;
import com.aiscript.common.exception.BusinessException;
import com.aiscript.common.pagination.PageQuery;
import com.aiscript.common.util.JsonUtils;
import com.aiscript.framework.tenant.TenantContext;
import com.aiscript.integration.llm.LlmChatResult;
import com.aiscript.integration.llm.LlmClient;
import com.aiscript.modules.asset.entity.AiAsset;
import com.aiscript.modules.asset.mapper.AiAssetMapper;
import com.aiscript.modules.brief.entity.AiBrief;
import com.aiscript.modules.brief.mapper.AiBriefMapper;
import com.aiscript.modules.generation.service.PaidOperationClaim;
import com.aiscript.modules.generation.service.PaidOperationCompletion;
import com.aiscript.modules.generation.service.PaidOperationCoordinator;
import com.aiscript.modules.generation.service.PaidOperationFailure;
import com.aiscript.modules.generation.service.PaidOperationFingerprint;
import com.aiscript.modules.generation.service.PaidOperationSpec;
import com.aiscript.modules.script.convert.ScriptConvert;
import com.aiscript.modules.script.dto.GenerateScriptDTO;
import com.aiscript.modules.script.dto.PolishScriptDTO;
import com.aiscript.modules.script.dto.ScriptSaveDTO;
import com.aiscript.modules.script.dto.TemplateSaveDTO;
import com.aiscript.modules.script.dto.TemplateStateDTO;
import com.aiscript.modules.script.entity.AiScriptPolishMessage;
import com.aiscript.modules.script.entity.AiScriptTemplate;
import com.aiscript.modules.script.mapper.AiScriptPolishMessageMapper;
import com.aiscript.modules.script.mapper.AiScriptTemplateMapper;
import com.aiscript.modules.script.service.ScriptPolishMessagePersistenceService;
import com.aiscript.modules.script.service.ScriptPolishCancellationRegistry;
import com.aiscript.modules.script.service.ScriptReviewService;
import com.aiscript.modules.script.service.ScriptService;
import com.aiscript.modules.script.vo.AdminScriptTemplateVO;
import com.aiscript.modules.script.vo.PolishScriptVO;
import com.aiscript.modules.script.vo.ScriptListVO;
import com.aiscript.modules.script.vo.ScriptPolishMessageVO;
import com.aiscript.modules.script.vo.ScriptTemplateVO;
import com.aiscript.modules.script.vo.ScriptVO;
import com.aiscript.modules.script.vo.ScriptVersionVO;
import com.aiscript.modules.storyboard.entity.AiStoryboardScript;
import com.aiscript.modules.storyboard.entity.AiStoryboardShot;
import com.aiscript.modules.storyboard.entity.AiScriptVersion;
import com.aiscript.modules.storyboard.mapper.AiScriptVersionMapper;
import com.aiscript.modules.storyboard.mapper.AiStoryboardScriptMapper;
import com.aiscript.modules.storyboard.mapper.AiStoryboardShotMapper;
import com.aiscript.modules.system.entity.SysScriptFormatConfig;
import com.aiscript.modules.system.mapper.SysScriptFormatConfigMapper;
import com.aiscript.modules.system.service.PromptRenderService;
import com.aiscript.modules.membership.service.MembershipEntitlementService;
import com.aiscript.modules.recyclebin.service.RecycleBinService;
import com.aiscript.security.LoginUser;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.query.QueryWrapper;
import com.baomidou.mybatisplus.core.metadata.IPage;
import com.baomidou.mybatisplus.extension.plugins.pagination.Page;
import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import java.util.stream.Stream;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.StringUtils;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;

@Service
@Slf4j
public class ScriptServiceImpl implements ScriptService {
    private static final Integer DEFAULT_TENANT_ID = 1;
    private static final Set<String> SCRIPT_STATUSES = Set.of(
        "draft", "pending_review", "changes_requested", "revised_pending_review", "approved"
    );
    private static final String DEFAULT_SCRIPT_TITLE_OUTPUT_RULE = """

        【脚本标题硬性规则】最终输出第一行必须严格使用“标题：<创意标题>”格式，标题应基于本次 Brief 和脚本内容创作，建议 10-30 个字，具体、有吸引力但不得编造产品事实。标题不得使用 Markdown 标题符号、加粗符号或占位符。标题行后空一行，再输出所选格式的完整脚本；若正文为 Markdown 表格，标题必须放在表格外，禁止把标题写成表格数据行。
        """;
    private static final String DEFAULT_SCRIPT_TITLE_POLISH_RULE = """

        【脚本标题规则】完整结果必须保留首行“标题：<创意标题>”及其后的空行。用户未明确要求修改标题时必须逐字保留原稿标题；只有用户明确要求改标题时才根据修改后的脚本更新标题。标题不得放入 Markdown 表格。
        """;

    private final AiStoryboardScriptMapper scriptMapper;
    private final AiScriptTemplateMapper templateMapper;
    private final AiScriptVersionMapper versionMapper;
    private final AiScriptPolishMessageMapper polishMessageMapper;
    private final AiStoryboardShotMapper shotMapper;
    private final AiBriefMapper briefMapper;
    private final AiAssetMapper assetMapper;
    private final SysScriptFormatConfigMapper scriptFormatMapper;
    private final LlmClient llmClient;
    private final PromptRenderService promptRenderService;
    private final MembershipEntitlementService entitlementService;
    private final PaidOperationCoordinator paidOperationCoordinator;
    private final PaidOperationFingerprint paidOperationFingerprint;
    private final ScriptPolishMessagePersistenceService polishMessagePersistenceService;
    private final ScriptPolishCancellationRegistry polishCancellationRegistry;
    private final ScriptReviewService scriptReviewService;
    private final RecycleBinService recycleBinService;
    private final TransactionTemplate transactionTemplate;

    public ScriptServiceImpl(
        AiStoryboardScriptMapper scriptMapper,
        AiScriptTemplateMapper templateMapper,
        AiScriptVersionMapper versionMapper,
        AiScriptPolishMessageMapper polishMessageMapper,
        AiStoryboardShotMapper shotMapper,
        AiBriefMapper briefMapper,
        AiAssetMapper assetMapper,
        SysScriptFormatConfigMapper scriptFormatMapper,
        LlmClient llmClient,
        PromptRenderService promptRenderService
        , MembershipEntitlementService entitlementService,
        PaidOperationCoordinator paidOperationCoordinator,
        PaidOperationFingerprint paidOperationFingerprint,
        ScriptPolishMessagePersistenceService polishMessagePersistenceService,
        ScriptPolishCancellationRegistry polishCancellationRegistry,
        ScriptReviewService scriptReviewService,
        RecycleBinService recycleBinService,
        PlatformTransactionManager transactionManager
    ) {
        this.scriptMapper = scriptMapper;
        this.templateMapper = templateMapper;
        this.versionMapper = versionMapper;
        this.polishMessageMapper = polishMessageMapper;
        this.shotMapper = shotMapper;
        this.briefMapper = briefMapper;
        this.assetMapper = assetMapper;
        this.scriptFormatMapper = scriptFormatMapper;
        this.llmClient = llmClient;
        this.promptRenderService = promptRenderService;
        this.entitlementService = entitlementService;
        this.paidOperationCoordinator = paidOperationCoordinator;
        this.paidOperationFingerprint = paidOperationFingerprint;
        this.polishMessagePersistenceService = polishMessagePersistenceService;
        this.polishCancellationRegistry = polishCancellationRegistry;
        this.scriptReviewService = scriptReviewService;
        this.recycleBinService = recycleBinService;
        this.transactionTemplate = new TransactionTemplate(transactionManager);
    }

    @Override
    public List<ScriptVO> list(Integer projectId) {
        scriptReviewService.internalAccessForProject(projectId);
        return scriptMapper.selectList(new LambdaQueryWrapper<AiStoryboardScript>()
                .eq(AiStoryboardScript::getTenantId, currentTenantId())
                .eq(AiStoryboardScript::getProjectId, projectId)
                .orderByDesc(AiStoryboardScript::getUpdateTime))
            .stream()
            .map(ScriptConvert::toScriptVO)
            .toList();
    }

    @Override
    public PageResult<ScriptListVO> page(PageQuery query, Integer projectId, String type, String status, String sortBy) {
        scriptReviewService.internalAccessForProject(projectId);
        List<String> scriptTypes = StringUtils.hasText(type)
            ? Arrays.stream(type.split(","))
                .map(String::trim)
                .filter(StringUtils::hasText)
                .distinct()
                .toList()
            : List.of();
        String keyword = StringUtils.hasText(query.getKeyword()) ? query.getKeyword().trim() : null;
        String normalizedStatus = StringUtils.hasText(status) ? status.trim() : null;
        Page<ScriptListVO> page = new Page<>(query.getPage(), query.getPageSize());
        IPage<ScriptListVO> result = scriptMapper.selectScriptPage(
            page,
            currentTenantId(),
            currentUserId(),
            projectId,
            keyword,
            scriptTypes,
            normalizedStatus,
            "product".equals(sortBy) ? "product" : "updated"
        );
        return new PageResult<>(
            result.getRecords(),
            result.getTotal(),
            result.getCurrent(),
            result.getSize(),
            result.getPages()
        );
    }

    @Override
    public List<ScriptVO> mineList() {
        return scriptMapper.selectList(new LambdaQueryWrapper<AiStoryboardScript>()
                .eq(AiStoryboardScript::getTenantId, currentTenantId())
                .eq(AiStoryboardScript::getCreateBy, currentUserId())
                .orderByDesc(AiStoryboardScript::getUpdateTime))
            .stream()
            .map(ScriptConvert::toScriptVO)
            .toList();
    }

    @Override
    public ScriptVO getById(Integer id) {
        AiStoryboardScript script = ownedScript(id);
        return ScriptConvert.toScriptVO(script);
    }

    @Override
    public ScriptVO generate(GenerateScriptDTO dto) {
        long totalStartedAt = System.nanoTime();
        final Integer targetProjectId;
        try {
            targetProjectId = Integer.valueOf(dto.getProjectId());
        } catch (NumberFormatException ex) {
            throw new BusinessException("项目参数错误");
        }
        // 项目协作关系是生成与 AI 能力的服务端授权边界。评审分享访问不具备该关系，
        // 即使绕过前端直接调用生成接口，也会在占用额度前被拒绝。
        scriptReviewService.internalAccessForProject(targetProjectId);
        Integer tenantId = currentTenantId();
        Integer userId = currentUserId();
        String requestNo = requirePaidRequestNo(dto.getRequestNo());
        long claimStartedAt = System.nanoTime();
        PaidOperationClaim claim = paidOperationCoordinator.claim(new PaidOperationSpec(
            tenantId,
            userId,
            targetProjectId,
            "script_generate",
            "paid_script_generate",
            "生成脚本",
            requestNo,
            paidOperationFingerprint.sha256(generateFingerprint(dto, targetProjectId)),
            requireExpectedPointCost(dto.getExpectedPointCost())
        ));
        if (!claim.newlyClaimed()) {
            return replayGenerateResult(claim);
        }
        log.info(
            "[SCRIPT_GENERATE_STAGE] stage=claim requestNo={} taskId={} projectId={} elapsedMs={}",
            requestNo, claim.taskId(), targetProjectId, elapsedMs(claimStartedAt)
        );
        String monthlyRequestNo = "script_generate:" + userId + ":" + requestNo;
        String concurrencyRequestNo = "task_concurrency:script:" + userId + ":" + requestNo;
        boolean quotasCommitted = false;
        try {
            long prepareStartedAt = System.nanoTime();
            GenerationPreparation preparation = transactionTemplate.execute(status -> {
                entitlementService.reserveQuota(
                    tenantId, userId, "TASK_CONCURRENCY_LIMIT", 1,
                    concurrencyRequestNo, "script_generate", null
                );
                entitlementService.reserveQuota(
                    tenantId, userId, "SCRIPT_MONTHLY_LIMIT", 1,
                    monthlyRequestNo, "script_generate", null
                );
                hydrateProductFrame(dto, false);
                return new GenerationPreparation(findBrief(dto), resolveGenerationTemplate(dto));
            });
            if (preparation == null) {
                throw new IllegalStateException("脚本生成准备事务未返回结果");
            }
            quotasCommitted = true;
            long prepareMs = elapsedMs(prepareStartedAt);
            log.info(
                "[SCRIPT_GENERATE_STAGE] stage=prepare requestNo={} taskId={} elapsedMs={}",
                requestNo, claim.taskId(), prepareMs
            );

            // 此处明确位于两个短事务之间。接口仍同步等待，但模型网络调用不再占用数据库事务/连接。
            if (TransactionSynchronizationManager.isActualTransactionActive()) {
                throw new IllegalStateException("模型调用前仍存在活动数据库事务");
            }
            GeneratedScriptContent generated = generateContent(
                dto,
                preparation.brief(),
                preparation.template(),
                requestNo,
                claim.taskId()
            );

            long persistStartedAt = System.nanoTime();
            ScriptVO result = transactionTemplate.execute(status -> persistGeneratedScript(
                dto,
                preparation,
                generated.content(),
                tenantId,
                userId,
                targetProjectId,
                monthlyRequestNo,
                concurrencyRequestNo,
                claim
            ));
            if (result == null) {
                throw new IllegalStateException("脚本生成落库事务未返回结果");
            }
            long persistMs = elapsedMs(persistStartedAt);
            LlmChatResult metrics = generated.metrics();
            log.info(
                "[SCRIPT_GENERATE_STAGE] stage=persist requestNo={} taskId={} elapsedMs={}",
                requestNo, claim.taskId(), persistMs
            );
            log.info(
                "[SCRIPT_GENERATE_TIMING] requestNo={} taskId={} projectId={} prepareMs={} promptBuildMs={} firstTokenMs={} firstContentMs={} modelGenerateMs={} persistMs={} totalMs={} provider={} platform={} model={} streamed={} promptTokens={} completionTokens={} reasoningTokens={} totalTokens={} inputChars={} outputChars={} fallback={}",
                requestNo,
                claim.taskId(),
                targetProjectId,
                prepareMs,
                generated.promptBuildMs(),
                metric(metrics, LlmChatResult::firstTokenLatencyMs),
                metric(metrics, LlmChatResult::firstContentLatencyMs),
                metrics == null ? null : metrics.totalLatencyMs(),
                persistMs,
                elapsedMs(totalStartedAt),
                metrics == null ? null : metrics.provider(),
                metrics == null ? null : metrics.platform(),
                metrics == null ? null : metrics.model(),
                metrics != null && metrics.streamed(),
                metric(metrics, LlmChatResult::promptTokens),
                metric(metrics, LlmChatResult::completionTokens),
                metric(metrics, LlmChatResult::reasoningTokens),
                metric(metrics, LlmChatResult::totalTokens),
                metrics == null ? null : metrics.inputCharacters(),
                metrics == null ? null : metrics.outputCharacters(),
                generated.fallback()
            );
            return result;
        } catch (RuntimeException exception) {
            cleanupFailedGeneration(
                claim,
                tenantId,
                userId,
                monthlyRequestNo,
                concurrencyRequestNo,
                quotasCommitted,
                exception
            );
            log.error(
                "[SCRIPT_GENERATE_TIMING] requestNo={} taskId={} projectId={} totalMs={} status=failed errorType={}",
                requestNo, claim.taskId(), targetProjectId, elapsedMs(totalStartedAt), exception.getClass().getSimpleName()
            );
            throw exception;
        }
    }

    private ScriptVO persistGeneratedScript(
        GenerateScriptDTO dto,
        GenerationPreparation preparation,
        String generatedContent,
        Integer tenantId,
        Integer userId,
        Integer targetProjectId,
        String monthlyRequestNo,
        String concurrencyRequestNo,
        PaidOperationClaim claim
    ) {
        if (StringUtils.hasText(dto.getProductFrameAssetId())) {
            productFrameReference(dto.getProductFrameAssetId(), true);
        }
        AiBrief generationBrief = preparation.brief();
        AiScriptTemplate generationTemplate = preparation.template();
        AiStoryboardScript script = new AiStoryboardScript();
        script.setTenantId(tenantId);
        script.setProjectId(targetProjectId);
        script.setBriefId(generationBrief.getId());
        script.setBriefSnapshot(buildProductInfo(generationBrief));
        script.setScriptName(defaultScriptName(dto));
        script.setScriptType(StringUtils.hasText(dto.getType()) ? dto.getType() : "original");
        ScriptFormatInfo generatedFormat = scriptFormatInfo(dto);
        script.setGenerationDuration(dto.getDuration());
        script.setGenerationFormat(dto.getFormat());
        script.setGenerationFormatName(generatedFormat.name());
        if (generationTemplate != null) {
            script.setGenerationTemplateId(generationTemplate.getId());
            script.setGenerationTemplateName(generationTemplate.getTemplateName());
        }
        if ("original".equals(script.getScriptType())) {
            script.setGenerationOriginalCategoryId(trimToNull(dto.getOriginalCategoryId()));
            script.setGenerationOriginalCategoryName(trimToNull(dto.getOriginalCategoryName()));
            script.setGenerationOriginalScenarioId(trimToNull(dto.getOriginalScenarioId()));
            script.setGenerationOriginalScenarioName(trimToNull(dto.getOriginalScenarioName()));
        }
        script.setStatus("draft");
        script.setAuditStatus("not_submitted");
        script.setContentText(generatedContent);
        script.setCreateBy(userId);
        scriptMapper.insert(script);

        AiScriptVersion version = createVersion(
            script,
            script.getContentText(),
            "AI 生成原稿",
            Map.of("source", "generate", "summary", "首次生成脚本")
        );

        AiStoryboardShot shot = new AiStoryboardShot();
        shot.setTenantId(script.getTenantId());
        shot.setScriptVersionId(version.getId());
        shot.setShotNo(1);
        shot.setShotType("特写");
        shot.setSceneDescription("产品出现在画面中央，展示核心卖点");
        shot.setLineText("这是根据当前输入生成的第一条分镜台词");
        shot.setDurationSeconds(new BigDecimal("3"));
        shot.setSellingPointNote("突出主卖点");
        shot.setRiskLevel("low");
        shot.setSortOrder(1);
        shotMapper.insert(shot);

        script.setCurrentVersionId(version.getId());
        scriptMapper.updateById(script);
        entitlementService.confirmQuota(monthlyRequestNo);
        entitlementService.releaseQuota(concurrencyRequestNo);
        ScriptVO result = ScriptConvert.toScriptVO(script);
        paidOperationCoordinator.complete(new PaidOperationCompletion(
            claim.taskId(), tenantId, userId, JsonUtils.toJson(result)
        ));
        return result;
    }

    private void cleanupFailedGeneration(
        PaidOperationClaim claim,
        Integer tenantId,
        Integer userId,
        String monthlyRequestNo,
        String concurrencyRequestNo,
        boolean quotasCommitted,
        RuntimeException cause
    ) {
        if (quotasCommitted) {
            releaseFailedGenerationQuota(monthlyRequestNo, "monthly", claim.taskId());
            releaseFailedGenerationQuota(concurrencyRequestNo, "concurrency", claim.taskId());
        }
        String errorMessage = StringUtils.hasText(cause.getMessage())
            ? cause.getMessage()
            : "脚本生成失败";
        try {
            paidOperationCoordinator.failAndRefund(new PaidOperationFailure(
                claim.taskId(), tenantId, userId, cause.getClass().getSimpleName(), errorMessage
            ));
        } catch (RuntimeException refundFailure) {
            log.error("脚本生成失败退款异常，taskId={}", claim.taskId(), refundFailure);
        }
    }

    private void releaseFailedGenerationQuota(String quotaRequestNo, String quotaType, Integer taskId) {
        try {
            entitlementService.releaseQuota(quotaRequestNo);
        } catch (RuntimeException releaseFailure) {
            log.error("脚本生成失败释放额度异常，taskId={} quotaType={}", taskId, quotaType, releaseFailure);
        }
    }

    private long elapsedMs(long startedAtNanos) {
        return Math.max(0, (System.nanoTime() - startedAtNanos) / 1_000_000);
    }

    private <T> T metric(LlmChatResult result, Function<LlmChatResult, T> getter) {
        return result == null ? null : getter.apply(result);
    }

    private record GenerationPreparation(AiBrief brief, AiScriptTemplate template) {
    }

    private record GeneratedScriptContent(
        String content,
        LlmChatResult metrics,
        long promptBuildMs,
        boolean fallback
    ) {
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public PolishScriptVO polish(Integer id, PolishScriptDTO dto) {
        AiStoryboardScript script = ownedScript(id);
        String sourceContent = StringUtils.hasText(dto.getContent()) ? dto.getContent().trim() : script.getContentText();
        if (!StringUtils.hasText(sourceContent)) {
            throw new BusinessException("原脚本内容为空，无法继续润色");
        }

        String instruction = dto.getInstruction().trim();
        Integer tenantId = currentTenantId();
        Integer userId = currentUserId();
        String requestNo = requirePaidRequestNo(dto.getRequestNo());
        ensurePaidOperationTransaction();
        PaidOperationClaim claim = paidOperationCoordinator.claim(new PaidOperationSpec(
            tenantId,
            userId,
            script.getProjectId(),
            "script_polish",
            "paid_script_polish",
            "继续润色",
            requestNo,
            paidOperationFingerprint.sha256(polishFingerprint(dto, script, sourceContent)),
            requireExpectedPointCost(dto.getExpectedPointCost())
        ));
        if (!claim.newlyClaimed()) {
            return replayPolishResult(claim);
        }

        AtomicReference<RuntimeException> failure = new AtomicReference<>();
        registerPaidOperationRollback(claim, tenantId, userId, failure);
        try {
            polishCancellationRegistry.register(tenantId, userId, script.getId(), requestNo);
            polishCancellationRegistry.throwIfCancelled(tenantId, userId, script.getId(), requestNo);
            hydrateProductFrame(dto);
            String briefContext = "";
        if (StringUtils.hasText(dto.getBriefId())) {
            try {
                AiBrief recalledBrief = briefMapper.selectAccessibleProjectBrief(
                    Integer.valueOf(dto.getBriefId()),
                    script.getProjectId(),
                    currentUserId(),
                    currentTenantId()
                );
                if (recalledBrief == null) {
                    throw new BusinessException("本次调用的产品 Brief 不属于当前项目或已被删除");
                }
                briefContext = "【本次明确调用的产品 Brief】\n" + buildProductInfo(recalledBrief);
            } catch (NumberFormatException exception) {
                throw new BusinessException("本次调用的产品 Brief 参数错误");
            }
        } else if (StringUtils.hasText(script.getBriefSnapshot())) {
            briefContext = "【脚本生成时的产品 Brief 快照】\n" + script.getBriefSnapshot();
        } else if (script.getBriefId() != null) {
            AiBrief originalBrief = briefMapper.selectById(script.getBriefId());
            if (originalBrief != null) {
                briefContext = "【原脚本关联的产品 Brief】\n" + buildProductInfo(originalBrief);
            }
        }
        String referenceContext = List.of(
            briefContext,
            StringUtils.hasText(dto.getProductFrameFileName())
                ? "【本次引用的画面文件】\n文件名：" + dto.getProductFrameFileName()
                : "",
            StringUtils.hasText(dto.getProductFrameContent())
                ? "【画面 OCR / 表格解析文字】\n" + dto.getProductFrameContent()
                : "",
            StringUtils.hasText(dto.getProductImage()) && !StringUtils.hasText(dto.getProductFrameContent())
                ? "【画面文件说明】图片已上传，但未识别到可用文字。不要臆测图片中的物体、场景或卖点。"
                : ""
        ).stream().filter(StringUtils::hasText).reduce((a, b) -> a + "\n\n" + b).orElse("");
        List<AiScriptPolishMessage> previousMessages = polishMessageMapper.selectList(
            new LambdaQueryWrapper<AiScriptPolishMessage>()
                .eq(AiScriptPolishMessage::getTenantId, currentTenantId())
                .eq(AiScriptPolishMessage::getScriptId, script.getId())
                .eq(AiScriptPolishMessage::getStatus, "success")
                .orderByAsc(AiScriptPolishMessage::getId)
        );
        String conversationHistory = previousMessages.stream()
            .map(message -> ("assistant".equals(message.getRole()) ? "AI" : "用户") + "：" + nullToEmpty(message.getContent()))
            .filter(StringUtils::hasText)
            .reduce((a, b) -> a + "\n" + b)
            .orElse("");
        String contextSnapshot = JsonUtils.toJson(Map.ofEntries(
            Map.entry("sourceContent", sourceContent),
            Map.entry("briefContext", briefContext),
            Map.entry("referenceContext", referenceContext),
            Map.entry("conversationHistory", conversationHistory),
            Map.entry("productFrameFileName", nullToEmpty(dto.getProductFrameFileName())),
            Map.entry("productFrameContent", nullToEmpty(dto.getProductFrameContent()))
        ));
        Integer polishMessageId = polishMessagePersistenceService.createUserMessage(
            currentTenantId(), currentUserId(), script.getId(), instruction, contextSnapshot
        );
        Map<String, String> variables = new HashMap<>();
        variables.put("instruction", StringUtils.hasText(referenceContext)
            ? instruction + "\n\n" + referenceContext
            : instruction);
        variables.put("content", sourceContent);
        variables.put("referenceContext", referenceContext);
        variables.put("conversationHistory", conversationHistory);
        TitlePromptRules titlePromptRules = titlePromptRules(variables);
        boolean preserveStructure = !requestsStructureChange(instruction);
        String structureRequirement = preserveStructure
            ? "\n\n【不可变结构约束】用户本次没有要求修改脚本配置。必须逐字保留原表头、列顺序、镜头行数、镜号和每一行时长；不得改变脚本格式、总时长或增删/合并/拆分镜头。只修改用户明确指出的内容字段。"
            : "\n\n【结构修改范围】用户明确要求调整时长、镜头或格式时，只修改要求明确涉及的结构项，其余表头、列顺序和配置保持不变。";
        try {
            PromptRenderService.RenderedPrompt renderedPrompt = promptRenderService.render(
                "script_polish",
                "你是专业商业短视频脚本编辑。请结合此前完整润色对话理解用户的连续修改意图，并严格依据用户的本次修改要求，以及本次重新提供的产品 Brief、画面 OCR 文字或表格解析文字润色原脚本。用户要求重新选择卖点时，只能从 Brief 和已解析文字中的真实信息选择，不能推测图片里未提供的视觉内容。保持原脚本的输出格式和表格列结构，只输出修改后的完整脚本，不要解释修改过程，不要添加 Markdown 代码块。" + structureRequirement,
                "【此前完整润色对话】\n{{conversationHistory}}\n\n请按修改要求重写原脚本。\n\n【本次修改要求】\n{{instruction}}\n\n{{referenceContext}}\n\n【当前脚本】\n{{content}}",
                variables
            );
            polishCancellationRegistry.throwIfCancelled(tenantId, userId, script.getId(), requestNo);
            String polishedContent = llmClient.chat(
                renderedPrompt.getSystemPrompt() + structureRequirement + titlePromptRules.polishRule(),
                renderedPrompt.getUserPrompt() + titlePromptRules.polishRule()
            );
            polishCancellationRegistry.throwIfCancelled(tenantId, userId, script.getId(), requestNo);
            if (!StringUtils.hasText(polishedContent) || "{}".equals(polishedContent.trim())) {
                throw new BusinessException("AI 未返回有效的润色内容，请稍后重试");
            }
            if (preserveStructure && !hasSameScriptStructure(sourceContent, polishedContent)) {
                String repairSystemPrompt = "你是脚本格式校正器。保持候选稿已经完成的文案修改，但必须恢复原稿的表头、列顺序、镜头行数、镜号和每一行时长。禁止改变脚本格式、总时长，禁止增删、合并或拆分镜头。只输出校正后的完整脚本。";
                String repairUserPrompt = "【原稿（结构与时长唯一标准）】\n" + sourceContent
                    + "\n\n【需要校正的候选稿】\n" + polishedContent;
                polishedContent = llmClient.chat(repairSystemPrompt, repairUserPrompt);
                polishCancellationRegistry.throwIfCancelled(tenantId, userId, script.getId(), requestNo);
                if (!StringUtils.hasText(polishedContent) || !hasSameScriptStructure(sourceContent, polishedContent)) {
                    throw new BusinessException("AI 返回内容改变了原脚本的时长、镜头数或表格格式，系统已阻止覆盖，请重试");
                }
            }

            String summaryInstruction = instruction.length() > 60 ? instruction.substring(0, 60) + "…" : instruction;
            String summary = "已根据修改要求完成润色：" + summaryInstruction;
            String sourceTitle = ScriptContentTitleNormalizer.extractTitle(sourceContent);
            String titleFallback = StringUtils.hasText(sourceTitle) ? sourceTitle : script.getScriptName();
            String finalContent = requestsTitleChange(instruction)
                ? ScriptContentTitleNormalizer.ensureTitle(polishedContent, titleFallback)
                : ScriptContentTitleNormalizer.forceTitle(polishedContent, titleFallback);
            polishCancellationRegistry.throwIfCancelled(tenantId, userId, script.getId(), requestNo);
            AiScriptVersion version = createVersion(
                script,
                finalContent,
                "AI 继续润色",
                Map.of(
                    "source", "ai_polish",
                    "instruction", instruction,
                    "summary", summary
                )
            );
            script.setContentText(finalContent);
            script.setCurrentVersionId(version.getId());
            scriptMapper.updateById(script);
            polishMessagePersistenceService.complete(polishMessageId);
            polishMessagePersistenceService.createAssistantMessage(
                currentTenantId(), currentUserId(), script.getId(), polishMessageId,
                "success", summary,
                JsonUtils.toJson(Map.of("scriptContent", finalContent, "scriptVersionId", String.valueOf(version.getId()))),
                null
            );
            PolishScriptVO result = new PolishScriptVO(finalContent, summary, normalizeScriptStatus(script.getStatus()));
            paidOperationCoordinator.complete(new PaidOperationCompletion(
                claim.taskId(), tenantId, userId, JsonUtils.toJson(result)
            ));
            return result;
        } catch (RuntimeException exception) {
            polishCancellationRegistry.throwIfCancelled(tenantId, userId, script.getId(), requestNo);
            String errorMessage = StringUtils.hasText(exception.getMessage()) ? exception.getMessage() : "润色失败，请稍后重试";
            polishMessagePersistenceService.fail(polishMessageId, errorMessage);
            polishMessagePersistenceService.createAssistantMessage(
                currentTenantId(), currentUserId(), script.getId(), polishMessageId,
                "failed", "润色失败：" + errorMessage, null, errorMessage
            );
            throw exception;
        }
        } catch (RuntimeException exception) {
            failure.set(exception);
            throw exception;
        } finally {
            polishCancellationRegistry.clear(tenantId, userId, script.getId(), requestNo);
        }
    }

    @Override
    public void cancelPolish(Integer id, String requestNo) {
        AiStoryboardScript script = ownedScript(id);
        if (!StringUtils.hasText(requestNo)) {
            throw new BusinessException("润色请求编号不能为空");
        }
        polishCancellationRegistry.cancel(currentTenantId(), currentUserId(), script.getId(), requestNo.trim());
    }

    @Override
    public List<ScriptPolishMessageVO> polishMessages(Integer id) {
        AiStoryboardScript script = ownedScript(id);
        return polishMessageMapper.selectList(new LambdaQueryWrapper<AiScriptPolishMessage>()
                .eq(AiScriptPolishMessage::getTenantId, currentTenantId())
                .eq(AiScriptPolishMessage::getScriptId, script.getId())
                .orderByAsc(AiScriptPolishMessage::getId))
            .stream()
            .map(this::toPolishMessageVO)
            .toList();
    }

    private ScriptPolishMessageVO toPolishMessageVO(AiScriptPolishMessage message) {
        ScriptPolishMessageVO vo = new ScriptPolishMessageVO();
        vo.setId(String.valueOf(message.getId()));
        vo.setReplyToId(message.getReplyToId() == null ? null : String.valueOf(message.getReplyToId()));
        vo.setRole(message.getRole());
        vo.setStatus(message.getStatus());
        vo.setContent(message.getContent());
        vo.setErrorMessage(message.getErrorMessage());
        vo.setCreatedAt(message.getCreateTime() == null ? null : message.getCreateTime().toString());
        return vo;
    }

    @Override
    public List<ScriptVersionVO> versions(Integer id) {
        AiStoryboardScript script = ownedScript(id);
        return versionMapper.selectList(new LambdaQueryWrapper<AiScriptVersion>()
                .eq(AiScriptVersion::getTenantId, currentTenantId())
                .eq(AiScriptVersion::getScriptId, script.getId())
                .orderByAsc(AiScriptVersion::getVersionNo))
            .stream()
            .map(version -> toVersionVO(version, script.getCurrentVersionId()))
            .toList();
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public ScriptVO restoreVersion(Integer id, Integer versionId) {
        AiStoryboardScript script = ownedScript(id);
        AiScriptVersion target = versionMapper.selectOne(new LambdaQueryWrapper<AiScriptVersion>()
            .eq(AiScriptVersion::getId, versionId)
            .eq(AiScriptVersion::getTenantId, currentTenantId())
            .eq(AiScriptVersion::getScriptId, script.getId())
            .last("LIMIT 1"));
        if (target == null) {
            throw new BusinessException("脚本历史版本不存在或无权恢复");
        }
        String content = snapshotValue(target, "content");
        if (!StringUtils.hasText(content)) {
            throw new BusinessException("该历史版本内容为空，无法恢复");
        }
        AiScriptVersion restored = createVersion(
            script,
            content,
            "恢复到版本 V" + target.getVersionNo(),
            Map.of(
                "source", "restore",
                "summary", "已恢复到版本 V" + target.getVersionNo(),
                "restoredFromVersionId", target.getId(),
                "restoredFromVersionNo", target.getVersionNo()
            )
        );
        script.setContentText(content);
        script.setCurrentVersionId(restored.getId());
        scriptMapper.updateById(script);
        return ScriptConvert.toScriptVO(script);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public ScriptVO update(Integer id, ScriptSaveDTO dto) {
        AiStoryboardScript script = ownedScript(id);
        String previousContent = script.getContentText();
        if (StringUtils.hasText(dto.getName())) {
            script.setScriptName(dto.getName());
        }
        if (StringUtils.hasText(dto.getType())) {
            script.setScriptType(dto.getType());
        }
        if (StringUtils.hasText(dto.getStatus())) {
            String status = normalizeScriptStatus(dto.getStatus());
            if (!SCRIPT_STATUSES.contains(status)) {
                throw new BusinessException("脚本状态无效");
            }
            script.setStatus(status);
        }
        String normalizedContent = null;
        if (dto.getContent() != null) {
            String previousTitle = ScriptContentTitleNormalizer.extractTitle(previousContent);
            normalizedContent = ScriptContentTitleNormalizer.ensureTitle(
                dto.getContent(),
                StringUtils.hasText(previousTitle) ? previousTitle : script.getScriptName()
            );
            script.setContentText(normalizedContent);
        }
        if (normalizedContent != null && !Objects.equals(previousContent, normalizedContent)) {
            AiScriptVersion version = createVersion(
                script,
                normalizedContent,
                "人工编辑并保存",
                Map.of("source", "manual", "summary", "已保存人工编辑内容")
            );
            script.setCurrentVersionId(version.getId());
        }
        scriptMapper.updateById(script);
        return ScriptConvert.toScriptVO(script);
    }

    private AiScriptVersion createVersion(
        AiStoryboardScript script,
        String content,
        String changeNote,
        Map<String, Object> metadata
    ) {
        AiScriptVersion latest = versionMapper.selectOne(new LambdaQueryWrapper<AiScriptVersion>()
            .eq(AiScriptVersion::getTenantId, script.getTenantId())
            .eq(AiScriptVersion::getScriptId, script.getId())
            .orderByDesc(AiScriptVersion::getVersionNo)
            .last("LIMIT 1"));
        Map<String, Object> snapshot = new LinkedHashMap<>();
        snapshot.put("content", content == null ? "" : content);
        snapshot.putAll(metadata);
        AiScriptVersion version = new AiScriptVersion();
        version.setTenantId(script.getTenantId());
        version.setScriptId(script.getId());
        version.setVersionNo(latest == null ? 1 : latest.getVersionNo() + 1);
        version.setVersionTitle(script.getScriptName() + " · V" + version.getVersionNo());
        version.setContentSnapshot(JsonUtils.toJson(snapshot));
        version.setChangeNote(changeNote);
        versionMapper.insert(version);
        return version;
    }

    private ScriptVersionVO toVersionVO(AiScriptVersion version, Integer currentVersionId) {
        Map<String, Object> snapshot = JsonUtils.toMap(version.getContentSnapshot());
        ScriptVersionVO vo = new ScriptVersionVO();
        vo.setId(String.valueOf(version.getId()));
        vo.setVersionNo(version.getVersionNo());
        vo.setTitle(version.getVersionTitle());
        vo.setContent(String.valueOf(snapshot.getOrDefault("content", "")));
        vo.setChangeNote(version.getChangeNote());
        vo.setSource(String.valueOf(snapshot.getOrDefault("source", "legacy")));
        vo.setInstruction(stringSnapshotValue(snapshot, "instruction"));
        vo.setSummary(stringSnapshotValue(snapshot, "summary"));
        vo.setRestoredFromVersionId(stringSnapshotValue(snapshot, "restoredFromVersionId"));
        vo.setCurrent(Objects.equals(version.getId(), currentVersionId));
        vo.setCreatedAt(version.getCreateTime() == null ? "" : version.getCreateTime().format(DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss")));
        return vo;
    }

    private String snapshotValue(AiScriptVersion version, String key) {
        return stringSnapshotValue(JsonUtils.toMap(version.getContentSnapshot()), key);
    }

    private String stringSnapshotValue(Map<String, Object> snapshot, String key) {
        Object value = snapshot.get(key);
        return value == null ? "" : String.valueOf(value);
    }

    private String normalizeScriptStatus(String status) {
        if ("pending".equals(status)) return "pending_review";
        if ("done".equals(status)) return "approved";
        return status;
    }

    private boolean requestsStructureChange(String instruction) {
        return instruction.matches("(?s).*?(?:时长|总时长|秒|分钟|镜头数|镜头数量|新增镜头|增加镜头|删除镜头|删掉镜头|合并镜头|拆分镜头|(?:改|调整|变成|控制为|控制在).{0,12}个?镜头|脚本格式|表格格式|表头|列顺序|改成.{0,8}(?:口播稿|拍摄稿|分镜表)).*");
    }

    private boolean requestsTitleChange(String instruction) {
        return instruction.matches("(?s).*?(?:脚本标题|标题|题目|题名|改名|重命名).*?");
    }

    private boolean hasSameScriptStructure(String source, String candidate) {
        MarkdownTableShape sourceShape = markdownTableShape(source);
        if (sourceShape == null) return true;
        MarkdownTableShape candidateShape = markdownTableShape(candidate);
        return candidateShape != null
            && sourceShape.headers().equals(candidateShape.headers())
            && sourceShape.rowCount() == candidateShape.rowCount()
            && sourceShape.shotNumbers().equals(candidateShape.shotNumbers())
            && sourceShape.durations().equals(candidateShape.durations());
    }

    private MarkdownTableShape markdownTableShape(String content) {
        List<List<String>> rows = Arrays.stream(content.split("\\R"))
            .map(String::trim)
            .filter(line -> line.startsWith("|") && line.endsWith("|"))
            .map(this::markdownCells)
            .filter(cells -> !cells.isEmpty())
            .toList();
        if (rows.size() < 3) return null;
        List<String> headers = rows.get(0).stream().map(this::normalizeStructureCell).toList();
        int durationIndex = -1;
        int shotIndex = -1;
        for (int index = 0; index < headers.size(); index++) {
            if (durationIndex < 0 && headers.get(index).contains("时长")) durationIndex = index;
            if (shotIndex < 0 && headers.get(index).matches("镜号|镜头编号|镜头")) shotIndex = index;
        }
        List<List<String>> dataRows = rows.subList(2, rows.size());
        List<String> durations = durationIndex < 0 ? List.of() : columnValues(dataRows, durationIndex);
        List<String> shotNumbers = shotIndex < 0 ? List.of() : columnValues(dataRows, shotIndex);
        return new MarkdownTableShape(headers, dataRows.size(), shotNumbers, durations);
    }

    private List<String> markdownCells(String line) {
        return Arrays.stream(line.substring(1, line.length() - 1).split("\\|", -1))
            .map(String::trim)
            .toList();
    }

    private List<String> columnValues(List<List<String>> rows, int index) {
        return rows.stream()
            .map(row -> index < row.size() ? normalizeStructureCell(row.get(index)) : "")
            .toList();
    }

    private String normalizeStructureCell(String value) {
        return value.replaceAll("\\s+", "").replaceAll("(?i)(秒|s)$", "");
    }

    private record MarkdownTableShape(
        List<String> headers,
        int rowCount,
        List<String> shotNumbers,
        List<String> durations
    ) {
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public void delete(Integer id) {
        AiStoryboardScript script = ownedScript(id);
        recycleBinService.moveScript(script);
        scriptMapper.deleteById(script.getId());
    }

    @Override
    public List<ScriptTemplateVO> enabledTemplates() {
        LambdaQueryWrapper<AiScriptTemplate> wrapper = baseEnabledTemplateQuery();
        String scope = entitlementService.getValue(currentTenantId(), currentUserId(), "TEMPLATE_ACCESS_SCOPE");
        if ("free_only".equals(scope)) {
            wrapper.eq(AiScriptTemplate::getLocked, 0).last("LIMIT 2");
        } else if (!entitlementService.hasFeature(currentTenantId(), currentUserId(), "HOT_TEMPLATE_ACCESS")) {
            wrapper.eq(AiScriptTemplate::getLocked, 0);
        }
        return templateMapper.selectList(wrapper).stream()
            .map(ScriptConvert::toTemplateVO)
            .toList();
    }
    @Override
    public PageResult<AdminScriptTemplateVO> templatePage(PageQuery query, String category) {
        LambdaQueryWrapper<AiScriptTemplate> wrapper = new LambdaQueryWrapper<>();
        if (StringUtils.hasText(query.getKeyword())) {
            wrapper.and(keywordWrapper -> keywordWrapper
                .like(AiScriptTemplate::getTemplateName, query.getKeyword())
                .or()
                .like(AiScriptTemplate::getTemplateSource, query.getKeyword())
                .or()
                .like(AiScriptTemplate::getDifficulty, query.getKeyword()));
        }
        if (StringUtils.hasText(category)) {
            wrapper.eq(AiScriptTemplate::getCategory, category);
        }
        wrapper.orderByAsc(AiScriptTemplate::getSortOrder)
            .orderByDesc(AiScriptTemplate::getUpdateTime)
            .orderByAsc(AiScriptTemplate::getId);
        IPage<AiScriptTemplate> page = templateMapper.selectPage(new Page<>(query.getPage(), query.getPageSize()), wrapper);
        List<AdminScriptTemplateVO> list = page.getRecords().stream().map(ScriptConvert::toAdminTemplateVO).toList();
        return new PageResult<>(list, page.getTotal(), page.getCurrent(), page.getSize(), page.getPages());
    }

    @Override
    public AdminScriptTemplateVO templateById(Integer id) {
        AiScriptTemplate template = templateMapper.selectById(id);
        if (template == null) {
            throw new BusinessException("模板不存在");
        }
        return ScriptConvert.toAdminTemplateVO(template);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public ScriptTemplateVO createTemplate(TemplateSaveDTO dto) {
        enforceCustomTemplateLimit(dto);
        AiScriptTemplate template = new AiScriptTemplate();
        fillTemplate(template, dto);
        template.setTenantId(currentTenantId());
        template.setAuditStatus("draft");
        template.setPublishStatus("offline");
        template.setStatus(0);
        templateMapper.insert(template);
        return ScriptConvert.toTemplateVO(template);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public ScriptTemplateVO updateTemplate(Integer id, TemplateSaveDTO dto) {
        AiScriptTemplate template = templateMapper.selectById(id);
        if (template == null) {
            throw new BusinessException("模板不存在");
        }
        fillTemplate(template, dto);
        templateMapper.updateById(template);
        return ScriptConvert.toTemplateVO(template);
    }

    @Override
    @Transactional(rollbackFor = Exception.class)
    public ScriptTemplateVO updateTemplateState(Integer id, TemplateStateDTO dto) {
        AiScriptTemplate template = templateMapper.selectById(id);
        if (template == null) {
            throw new BusinessException("模板不存在");
        }
        if (StringUtils.hasText(dto.getAuditStatus())) {
            String auditStatus = dto.getAuditStatus();
            if (!List.of("draft", "running", "approved", "rejected").contains(auditStatus)) {
                throw new BusinessException("模板审核状态无效");
            }
            template.setAuditStatus(auditStatus);
            if (!"approved".equals(auditStatus)) {
                template.setPublishStatus("offline");
                template.setStatus(0);
            }
        }
        if (StringUtils.hasText(dto.getPublishStatus())) {
            String publishStatus = dto.getPublishStatus();
            if (!List.of("online", "offline").contains(publishStatus)) {
                throw new BusinessException("模板上下架状态无效");
            }
            if ("online".equals(publishStatus) && !"approved".equals(template.getAuditStatus())) {
                throw new BusinessException("模板审核通过后才能上架");
            }
            template.setPublishStatus(publishStatus);
            template.setStatus("online".equals(publishStatus) ? 1 : 0);
        }
        if (dto.getLocked() != null) {
            template.setLocked(Boolean.TRUE.equals(dto.getLocked()) ? 1 : 0);
        }
        templateMapper.updateById(template);
        return ScriptConvert.toTemplateVO(template);
    }

    @Override
    public void deleteTemplate(Integer id) {
        templateMapper.deleteById(id);
    }

    private Map<String, Object> generateFingerprint(GenerateScriptDTO dto, Integer projectId) {
        Map<String, Object> fingerprint = new LinkedHashMap<>();
        fingerprint.put("operation", "script_generate");
        fingerprint.put("projectId", projectId);
        fingerprint.put("request", paidBusinessInput(dto));
        return fingerprint;
    }

    private Map<String, Object> polishFingerprint(
        PolishScriptDTO dto,
        AiStoryboardScript script,
        String sourceContent
    ) {
        Map<String, Object> fingerprint = new LinkedHashMap<>();
        fingerprint.put("operation", "script_polish");
        fingerprint.put("scriptId", script.getId());
        fingerprint.put("sourceContent", sourceContent);
        fingerprint.put("request", paidBusinessInput(dto));
        return fingerprint;
    }

    private Map<String, Object> paidBusinessInput(Object dto) {
        Map<String, Object> request = new LinkedHashMap<>(JsonUtils.toMap(JsonUtils.toJson(dto)));
        request.remove("requestNo");
        request.remove("expectedPointCost");
        return request;
    }

    private String requirePaidRequestNo(String requestNo) {
        if (!StringUtils.hasText(requestNo)) {
            throw new BusinessException("水滴操作请求号不能为空");
        }
        return requestNo.trim();
    }

    private long requireExpectedPointCost(Long expectedPointCost) {
        if (expectedPointCost == null || expectedPointCost < 0) {
            throw new BusinessException("水滴费用参数错误");
        }
        return expectedPointCost;
    }

    private void ensurePaidOperationTransaction() {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            throw new IllegalStateException("付费操作必须在事务中执行");
        }
    }

    private ScriptVO replayGenerateResult(PaidOperationClaim claim) {
        requireSuccessfulReplay(claim);
        ScriptVO result = JsonUtils.fromJson(claim.resultPayload(), ScriptVO.class);
        if (result == null || !StringUtils.hasText(result.getId())) {
            throw new BusinessException(ResultCode.CONFLICT, "已完成的脚本生成结果不完整");
        }
        return result;
    }

    private PolishScriptVO replayPolishResult(PaidOperationClaim claim) {
        requireSuccessfulReplay(claim);
        Map<String, Object> result = JsonUtils.toMap(claim.resultPayload());
        if (!result.containsKey("content") || !result.containsKey("summary")) {
            throw new BusinessException(ResultCode.CONFLICT, "已完成的脚本润色结果不完整");
        }
        return new PolishScriptVO(
            String.valueOf(result.get("content")),
            String.valueOf(result.get("summary")),
            result.get("status") == null ? null : String.valueOf(result.get("status"))
        );
    }

    private void requireSuccessfulReplay(PaidOperationClaim claim) {
        if (claim.isSuccess()) {
            return;
        }
        if (claim.isFailed()) {
            throw new BusinessException(ResultCode.CONFLICT, "该请求此前执行失败，请使用新的请求号重试");
        }
        throw new BusinessException(ResultCode.CONFLICT, "该请求正在处理中，请勿重复提交");
    }

    private void registerPaidOperationRollback(
        PaidOperationClaim claim,
        Integer tenantId,
        Integer userId,
        AtomicReference<RuntimeException> failure
    ) {
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status == TransactionSynchronization.STATUS_COMMITTED) {
                    return;
                }
                RuntimeException cause = failure.get();
                String errorCode = cause == null ? "TRANSACTION_ROLLED_BACK" : cause.getClass().getSimpleName();
                String errorMessage = cause == null || !StringUtils.hasText(cause.getMessage())
                    ? "付费操作事务回滚"
                    : cause.getMessage();
                try {
                    paidOperationCoordinator.failAndRefund(new PaidOperationFailure(
                        claim.taskId(), tenantId, userId, errorCode, errorMessage
                    ));
                } catch (RuntimeException refundFailure) {
                    log.error("付费操作回滚后退款失败，taskId={}", claim.taskId(), refundFailure);
                }
            }
        });
    }

    private String defaultScriptName(GenerateScriptDTO dto) {
        String productName = "未命名产品";
        if (StringUtils.hasText(dto.getBriefId())) {
            try {
                AiBrief brief = briefMapper.selectById(Integer.valueOf(dto.getBriefId()));
                if (brief != null && StringUtils.hasText(brief.getProductName())) {
                    productName = brief.getProductName().trim();
                }
            } catch (NumberFormatException ignored) {
                // 生成流程会在后续参数校验中返回明确错误，这里仅兜底脚本名。
            }
        }
        String tabName = switch (StringUtils.hasText(dto.getType()) ? dto.getType() : "original") {
            case "viral" -> "爆款复刻";
            case "template" -> "脚本模板库";
            default -> "AI原创";
        };
        String date = LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyyMMdd"));
        return productName + tabName + date;
    }

    private GeneratedScriptContent generateContent(
        GenerateScriptDTO dto,
        AiBrief brief,
        AiScriptTemplate generationTemplate,
        String requestNo,
        Integer taskId
    ) {
        long promptBuildStartedAt = System.nanoTime();
        String userPrompt = StringUtils.hasText(dto.getPrompt()) ? dto.getPrompt() : "";
        String productInfo = buildProductInfo(brief);
        String templateText = "template".equals(dto.getType()) ? templateInstruction(generationTemplate) : "";
        ScriptFormatInfo formatInfo = scriptFormatInfo(dto);
        Map<String, String> variables = new HashMap<>();
        variables.put("prompt", userPrompt);
        variables.put("userPrompt", userPrompt);
        variables.put("brief", productInfo);
        variables.put("productInfo", productInfo);
        variables.put("productName", brief == null ? "" : nullToEmpty(brief.getProductName()));
        variables.put("price", brief == null ? "" : nullToEmpty(brief.getPrice()));
        variables.put("slogan", brief == null ? "" : nullToEmpty(brief.getSlogan()));
        variables.put("primarySellingPoint", brief == null ? "" : nullToEmpty(brief.getPrimarySellingPoint()));
        variables.put("targetAudience", brief == null ? "" : nullToEmpty(brief.getTargetAudience()));
        variables.put("targetScene", brief == null ? "" : nullToEmpty(brief.getTargetScene()));
        variables.put("otherRequirements", brief == null ? "" : nullToEmpty(brief.getOtherRequirements()));
        variables.put("briefContent", brief == null ? "" : nullToEmpty(brief.getBriefContent()));
        variables.put("template", templateText);
        variables.put("type", dto.getType() == null ? "" : dto.getType());
        variables.put("duration", dto.getDuration() == null ? "" : dto.getDuration());
        variables.put("format", dto.getFormat() == null ? "" : dto.getFormat());
        variables.put("formatName", formatInfo.name());
        variables.put("formatRequirement", formatInfo.requirement());
        variables.put("referenceUrl", dto.getReferenceUrl() == null ? "" : dto.getReferenceUrl());
        variables.put("referenceCopy", dto.getReferenceCopy() == null ? "" : dto.getReferenceCopy());
        variables.put("structureAnalysis", dto.getStructureAnalysis() == null ? "" : dto.getStructureAnalysis());
        PromptRenderService.RenderedPrompt renderedPrompt = promptRenderService.render(
            scriptGenerateSceneCode(dto.getType()),
            "你是专业商业短视频脚本策划，只输出最终可拍摄脚本，不输出解释、假设、占位符或使用说明。上传图片只提供 OCR 识别文字，不代表已识别图片中的物体或场景；不得推测 OCR 文字之外的视觉信息。",
            "请根据下方内容信息，按平台配置的脚本生成规范输出最终脚本。不要输出解释、变量说明、假设说明或占位符。",
            variables
        );
        String contentContext = buildScriptContentContext(dto, productInfo, templateText, userPrompt, formatInfo);
        String isolationRule = generationIsolationRule(dto.getType());
        if (StringUtils.hasText(userPrompt) && ("viral".equals(dto.getType()) || "template".equals(dto.getType()))) {
            isolationRule += "\n【用户补充要求】将本次创作要求落实到脚本中。若要求指定了目标人群、使用场景、文案口吻或强调的卖点，以本次要求为创作重点，同时遵守脚本格式、时长及产品事实。";
        }
        TitlePromptRules titlePromptRules = titlePromptRules(variables);
        String modelSystemPrompt = renderedPrompt.getSystemPrompt() + "\n\n" + isolationRule + titlePromptRules.generationRule();
        String modelUserPrompt = renderedPrompt.getUserPrompt()
            + "\n\n【本次生成内容信息】\n" + contentContext
            + "\n\n" + isolationRule
            + titlePromptRules.generationRule();
        long promptBuildMs = elapsedMs(promptBuildStartedAt);
        try {
            LlmChatResult metrics = llmClient.chatWithMetrics(modelSystemPrompt, modelUserPrompt);
            String content = metrics.content();
            log.info(
                "[SCRIPT_GENERATE_STAGE] stage=model requestNo={} taskId={} firstTokenMs={} firstContentMs={} generateMs={} promptTokens={} completionTokens={} reasoningTokens={} totalTokens={} finishReason={}",
                requestNo,
                taskId,
                metrics.firstTokenLatencyMs(),
                metrics.firstContentLatencyMs(),
                metrics.totalLatencyMs(),
                metrics.promptTokens(),
                metrics.completionTokens(),
                metrics.reasoningTokens(),
                metrics.totalTokens(),
                metrics.finishReason()
            );
            if (StringUtils.hasText(content) && !"{}".equals(content.trim())) {
                return new GeneratedScriptContent(
                    ScriptContentTitleNormalizer.ensureTitle(content, fallbackContentTitle(dto, brief)),
                    metrics,
                    promptBuildMs,
                    false
                );
            }
            String fallbackContent = "【AI脚本草稿】" + (StringUtils.hasText(productInfo) ? productInfo : userPrompt) + "\n镜头1：产品核心卖点开场，引出用户痛点。\n镜头2：展示使用场景和利益点。\n镜头3：用行动号召收束。";
            return new GeneratedScriptContent(
                ScriptContentTitleNormalizer.ensureTitle(fallbackContent, fallbackContentTitle(dto, brief)),
                metrics,
                promptBuildMs,
                true
            );
        } catch (RuntimeException ex) {
            log.warn(
                "[SCRIPT_GENERATE_STAGE] stage=model requestNo={} taskId={} status=fallback errorType={} errorMessage={}",
                requestNo,
                taskId,
                ex.getClass().getSimpleName(),
                ex.getMessage()
            );
            return new GeneratedScriptContent(
                ScriptContentTitleNormalizer.ensureTitle(
                    fallbackScriptContent(dto, StringUtils.hasText(productInfo) ? productInfo : userPrompt),
                    fallbackContentTitle(dto, brief)
                ),
                null,
                promptBuildMs,
                true
            );
        }
    }

    private String fallbackContentTitle(GenerateScriptDTO dto, AiBrief brief) {
        String productName = brief != null && StringUtils.hasText(brief.getProductName())
            ? brief.getProductName().trim()
            : "产品";
        String titleSuffix = switch (StringUtils.hasText(dto.getType()) ? dto.getType() : "original") {
            case "viral" -> "爆款灵感短视频";
            case "template" -> "高转化短视频";
            default -> "创意短视频";
        };
        return productName + titleSuffix;
    }

    private String scriptGenerateSceneCode(String type) {
        return switch (StringUtils.hasText(type) ? type : "original") {
            case "viral" -> "script_generate_viral";
            case "template" -> "script_generate_template";
            default -> "script_generate_original";
        };
    }

    private AiBrief findBrief(GenerateScriptDTO dto) {
        if (!StringUtils.hasText(dto.getBriefId())) {
            throw new BusinessException("请先选择产品 Brief 后再生成脚本");
        }
        try {
            AiBrief brief = briefMapper.selectAccessibleProjectBrief(
                Integer.valueOf(dto.getBriefId()),
                Integer.valueOf(dto.getProjectId()),
                currentUserId(),
                currentTenantId()
            );
            if (brief == null) {
                throw new BusinessException("所选产品 Brief 不属于当前项目，请重新选择产品");
            }
            return brief;
        } catch (NumberFormatException ex) {
            throw new BusinessException("产品 Brief 参数错误");
        }
    }

    private AiStoryboardScript ownedScript(Integer id) {
        return scriptReviewService.internalScript(id);
    }

    private Integer currentTenantId() {
        return TenantContext.getTenantId() == null ? DEFAULT_TENANT_ID : TenantContext.getTenantId();
    }

    private Integer currentUserId() {
        return currentUser().getUserId();
    }

    private LoginUser currentUser() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !(authentication.getPrincipal() instanceof LoginUser loginUser)) {
            throw new BusinessException("请先登录");
        }
        return loginUser;
    }

    private String buildScriptContentContext(GenerateScriptDTO dto, String productInfo, String templateText, String userPrompt, ScriptFormatInfo formatInfo) {
        if ("viral".equals(dto.getType())) {
            return List.of(
                "生成任务：根据我提供的拆解结果文案和文案结构分析，用我选择的产品信息，按照拆解文案的风格和结构进行复刻，生成新的商业短视频脚本。",
                "产品信息：\n" + nullToEmpty(productInfo),
                "拆解结果文案：\n" + nullToEmpty(dto.getReferenceCopy()),
                "文案结构分析：\n" + nullToEmpty(dto.getStructureAnalysis()),
                "脚本格式：" + formatInfo.name(),
                "脚本格式要求：\n" + formatInfo.requirement(),
                "脚本时长：" + nullToEmpty(dto.getDuration()),
                "上传画面文件：" + nullToEmpty(dto.getProductFrameFileName()),
                "上传画面 OCR / 表格解析文字：\n" + nullToEmpty(dto.getProductFrameContent()),
                "用户补充要求：\n" + nullToEmpty(userPrompt)
            ).stream().filter(line -> !line.endsWith("：\n") && !line.endsWith("：")).toList().stream().reduce((a, b) -> a + "\n\n" + b).orElse("");
        }
        List<String> commonContext = List.of(
            ("original".equals(dto.getType()) ? "用户提示词" : "用户补充要求") + "：\n" + nullToEmpty(userPrompt),
            "产品 Brief：\n" + nullToEmpty(productInfo),
            "脚本类型：" + nullToEmpty(dto.getType()),
            "脚本格式：" + formatInfo.name(),
            "脚本格式要求：\n" + formatInfo.requirement(),
            "脚本时长：" + nullToEmpty(dto.getDuration()),
            "上传画面文件：" + nullToEmpty(dto.getProductFrameFileName()),
            "上传画面 OCR / 表格解析文字：\n" + nullToEmpty(dto.getProductFrameContent())
        );
        if (!"template".equals(dto.getType())) {
            return commonContext.stream()
                .filter(line -> !line.endsWith("：\n") && !line.endsWith("："))
                .reduce((a, b) -> a + "\n\n" + b)
                .orElse("");
        }
        return Stream.concat(commonContext.stream(), Stream.of("模板信息：\n" + nullToEmpty(templateText)))
            .filter(line -> !line.endsWith("：\n") && !line.endsWith("："))
            .reduce((a, b) -> a + "\n\n" + b)
            .orElse("");
    }

    private String generationIsolationRule(String type) {
        return switch (StringUtils.hasText(type) ? type : "original") {
            case "viral" -> "【生成模式隔离规则】本次是爆款复刻，根据本次参考文案和结构分析提炼创作结构，结合当前产品 Brief 和脚本配置生成。不得调用模板库脚本或其他历史脚本。";
            case "template" -> "【生成模式隔离规则】本次是模板生成，根据本次明确选择的模板组织脚本，结合当前产品 Brief 和脚本配置生成。不得调用其他模板或其他历史脚本。";
            default -> "【原创隔离规则】本次必须从零原创，只能使用用户本次提示词、所选产品 Brief、脚本配置和本次上传画面解析内容。禁止读取、模仿、改写、复述模板库脚本、爆款参考文案或任何历史脚本；即使请求中意外携带模板或参考字段也必须忽略。";
        };
    }

    private String buildProductInfo(AiBrief brief) {
        if (brief == null) {
            return "";
        }
        return List.of(
            "产品名称：" + nullToEmpty(brief.getProductName()),
            "Brief 名称：" + nullToEmpty(brief.getBriefName()),
            "产品型号：" + nullToEmpty(brief.getProductModel()),
            "价格：" + nullToEmpty(brief.getPrice()),
            "Slogan：" + nullToEmpty(brief.getSlogan()),
            "核心卖点：" + nullToEmpty(brief.getPrimarySellingPoint()),
            "目标人群：" + nullToEmpty(brief.getTargetAudience()),
            "目标场景：" + nullToEmpty(brief.getTargetScene()),
            "其他要求：" + nullToEmpty(brief.getOtherRequirements()),
            "完整 Brief：" + nullToEmpty(brief.getBriefContent())
        ).stream().filter(line -> !line.endsWith("：")).toList().stream().reduce((a, b) -> a + "\n" + b).orElse("");
    }

    private void hydrateProductFrame(GenerateScriptDTO dto) {
        hydrateProductFrame(dto, true);
    }

    private void hydrateProductFrame(GenerateScriptDTO dto, boolean incrementUsage) {
        ProductFrameReference reference = productFrameReference(dto.getProductFrameAssetId(), incrementUsage);
        if (reference == null) {
            return;
        }
        dto.setProductFrameFileName(reference.fileName());
        dto.setProductFrameContent(reference.extractedText());
        dto.setProductImage(reference.previewUrl());
        dto.setProductFrame(reference.previewUrl());
    }

    private void hydrateProductFrame(PolishScriptDTO dto) {
        ProductFrameReference reference = productFrameReference(dto.getProductFrameAssetId(), true);
        if (reference == null) {
            return;
        }
        dto.setProductFrameFileName(reference.fileName());
        dto.setProductFrameContent(reference.extractedText());
        dto.setProductImage(reference.previewUrl());
    }

    private ProductFrameReference productFrameReference(String assetId, boolean incrementUsage) {
        if (!StringUtils.hasText(assetId)) {
            return null;
        }
        final Integer parsedAssetId;
        try {
            parsedAssetId = Integer.valueOf(assetId);
        } catch (NumberFormatException ex) {
            throw new BusinessException("产品画面资产参数错误");
        }
        AiAsset asset = assetMapper.selectOne(new LambdaQueryWrapper<AiAsset>()
            .eq(AiAsset::getId, parsedAssetId)
            .eq(AiAsset::getTenantId, currentTenantId())
            .eq(AiAsset::getOwnerId, currentUserId())
            .eq(AiAsset::getCategory, "product-frame-library")
            .last("LIMIT 1"));
        if (asset == null) {
            throw new BusinessException("产品画面资产不存在或无权使用");
        }
        Object extractedText = JsonUtils.toMap(asset.getMetadataJson()).get("extractedText");
        if (incrementUsage) {
            asset.setUsageCount((asset.getUsageCount() == null ? 0 : asset.getUsageCount()) + 1);
            assetMapper.updateById(asset);
        }
        return new ProductFrameReference(
            asset.getAssetName(),
            extractedText instanceof String text ? text : "",
            asset.getPreviewUrl()
        );
    }

    private record ProductFrameReference(String fileName, String extractedText, String previewUrl) {
    }

    private AiScriptTemplate resolveGenerationTemplate(GenerateScriptDTO dto) {
        if (!"template".equals(dto.getType())) {
            return null;
        }
        if (!StringUtils.hasText(dto.getTemplateId())) {
            throw new BusinessException("请先选择脚本模板");
        }
        final Integer templateId;
        try {
            templateId = Integer.valueOf(dto.getTemplateId());
        } catch (NumberFormatException ex) {
            throw new BusinessException("模板参数错误");
        }
        AiScriptTemplate template = templateMapper.selectById(templateId);
        if (template == null) {
            throw new BusinessException("模板不存在");
        }
        if (!"approved".equals(template.getAuditStatus()) || !"online".equals(template.getPublishStatus())) {
            throw new BusinessException("该模板尚未审核通过或已下架");
        }
        ensureTemplateAccess(template);
        return template;
    }

    private String templateInstruction(AiScriptTemplate template) {
        if (template == null) {
            return "模板要求：无指定模板，按标准短视频分镜脚本生成。";
        }
        return "模板要求：参考模板《" + template.getTemplateName() + "》；分类：" + nullToEmpty(template.getCategory())
            + "；适用演员/账号：" + nullToEmpty(template.getActor())
            + "；适用人群：" + nullToEmpty(template.getPeople())
            + "；难度：" + nullToEmpty(template.getDifficulty()) + "。"
            + "\n段落结构拆解：" + nullToEmpty(template.getParagraphStructure())
            + "\n情绪转折点：" + nullToEmpty(template.getEmotionTurningPoints())
            + "\n钩子提炼：" + nullToEmpty(template.getFirstFiveSecondsHook())
            + "\n结构模型公式：" + nullToEmpty(template.getStructureFormula())
            + "\n公式执行清单：" + nullToEmpty(template.getFormulaExecutionChecklist())
            + "\n脚本模版库提示词：" + nullToEmpty(template.getScriptTemplateLibrary())
            + "\n完整参考视频（仅后台生成时使用）：" + nullToEmpty(firstText(template.getFullVideoUrl(), template.getReferenceUrl()))
            + "\n参考说明：" + nullToEmpty(template.getReferenceDesc());
    }

    private void ensureTemplateAccess(AiScriptTemplate template) {
        if (template.getLocked() != null && template.getLocked() == 1) {
            entitlementService.requireFeature(currentTenantId(), currentUserId(), "HOT_TEMPLATE_ACCESS");
        }
        String scope = entitlementService.getValue(currentTenantId(), currentUserId(), "TEMPLATE_ACCESS_SCOPE");
        if (!"free_only".equals(scope)) {
            return;
        }
        boolean freeTemplate = templateMapper.selectList(baseEnabledTemplateQuery()
                .eq(AiScriptTemplate::getLocked, 0)
                .last("LIMIT 2"))
            .stream()
            .anyMatch(item -> item.getId().equals(template.getId()));
        if (!freeTemplate) {
            throw new BusinessException("免费体验版仅可使用 2 个免费模板");
        }
    }

    private LambdaQueryWrapper<AiScriptTemplate> baseEnabledTemplateQuery() {
        return new LambdaQueryWrapper<AiScriptTemplate>()
            .eq(AiScriptTemplate::getStatus, 1)
            .eq(AiScriptTemplate::getAuditStatus, "approved")
            .eq(AiScriptTemplate::getPublishStatus, "online")
            .orderByAsc(AiScriptTemplate::getSortOrder)
            .orderByDesc(AiScriptTemplate::getUpdateTime)
            .orderByAsc(AiScriptTemplate::getId);
    }
    private ScriptFormatInfo scriptFormatInfo(GenerateScriptDTO dto) {
        String format = dto.getFormat();
        if (StringUtils.hasText(format)) {
            SysScriptFormatConfig config = scriptFormatMapper.selectOne(new QueryWrapper<SysScriptFormatConfig>()
                .eq("code", format)
                .eq("status", 1)
                .last("limit 1"));
            if (config != null) {
                return new ScriptFormatInfo(
                    StringUtils.hasText(config.name) ? config.name : displayFormat(format),
                    StringUtils.hasText(config.formatRequirement) ? config.formatRequirement : nullToEmpty(dto.getFormatRequirement())
                );
            }
        }
        return new ScriptFormatInfo(displayFormat(format), nullToEmpty(dto.getFormatRequirement()));
    }

    private String displayFormat(String format) {
        if ("oral".equals(format)) {
            return "口播脚本";
        }
        if ("shot".equals(format)) {
            return "拍摄脚本";
        }
        return "分镜脚本表";
    }

    private record ScriptFormatInfo(String name, String requirement) {
    }

    private TitlePromptRules titlePromptRules(Map<String, String> variables) {
        PromptRenderService.RenderedPrompt renderedPrompt = promptRenderService.render(
            "script_title_rules",
            DEFAULT_SCRIPT_TITLE_OUTPUT_RULE,
            DEFAULT_SCRIPT_TITLE_POLISH_RULE,
            variables
        );
        return new TitlePromptRules(
            "\n\n" + renderedPrompt.getSystemPrompt().trim(),
            "\n\n" + renderedPrompt.getUserPrompt().trim()
        );
    }

    private record TitlePromptRules(String generationRule, String polishRule) {
    }

    private String nullToEmpty(String value) {
        return value == null ? "" : value;
    }

    private String firstText(String primary, String fallback) {
        return StringUtils.hasText(primary) ? primary : fallback;
    }

    private String trimToNull(String value) {
        return StringUtils.hasText(value) ? value.trim() : null;
    }

    private String fallbackScriptContent(GenerateScriptDTO dto, String prompt) {
        String duration = StringUtils.hasText(dto.getDuration()) ? dto.getDuration() : "30s";
        ScriptFormatInfo formatInfo = scriptFormatInfo(dto);
        return "【AI脚本草稿】\n"
            + "脚本时长：" + duration + "\n"
            + "脚本格式：" + formatInfo.name() + "\n"
            + "脚本格式要求：" + formatInfo.requirement() + "\n"
            + ("original".equals(dto.getType()) ? "用户提示词：" : "创作需求：") + prompt + "\n\n"
            + "开场钩子：别再用普通方式介绍产品了，先让用户看到真实痛点。\n"
            + "痛点共鸣：把目标人群每天都会遇到的麻烦说清楚，让用户产生代入感。\n"
            + "卖点展开：围绕核心卖点给出具体场景，展示产品如何解决问题。\n"
            + "信任证明：补充使用反馈、效果变化或对比细节，降低用户决策顾虑。\n"
            + "行动引导：用一句明确的利益点收尾，引导点击、咨询或下单。";
    }

    private void fillTemplate(AiScriptTemplate template, TemplateSaveDTO dto) {
        template.setTemplateName(dto.getName());
        template.setCategory(dto.getCategory());
        template.setTemplateSource(dto.getTemplateSource());
        template.setActor(dto.getActor());
        template.setPeople(dto.getPeople());
        template.setPopularity(dto.getPopularity());
        template.setDifficulty(dto.getDifficulty());
        template.setParagraphStructure(dto.getParagraphStructure());
        template.setEmotionTurningPoints(dto.getEmotionTurningPoints());
        template.setFirstFiveSecondsHook(dto.getFirstFiveSecondsHook());
        template.setStructureFormula(dto.getStructureFormula());
        template.setFormulaExecutionChecklist(dto.getFormulaExecutionChecklist());
        template.setScriptTemplateLibrary(dto.getScriptTemplateLibrary());
        template.setReferenceUrl(dto.getReferenceUrl());
        template.setReferenceDesc(dto.getReferenceDesc());
        template.setPreviewVideoUrl(dto.getPreviewVideoUrl());
        template.setFullVideoUrl(dto.getFullVideoUrl());
        template.setSortOrder(dto.getSortOrder() == null ? 0 : dto.getSortOrder());
        if (dto.getLocked() != null || template.getLocked() == null) {
            template.setLocked(Boolean.TRUE.equals(dto.getLocked()) ? 1 : 0);
        }
    }

    private void enforceCustomTemplateLimit(TemplateSaveDTO dto) {
        LoginUser user = currentUser();
        if ("admin".equals(user.getUserType()) && isPlatformTemplate(dto)) {
            return;
        }
        long limit = entitlementService.getLimit(currentTenantId(), currentUserId(), "CUSTOM_TEMPLATE_LIMIT");
        if (limit < 0) {
            return;
        }
        Long existing = templateMapper.selectCount(new LambdaQueryWrapper<AiScriptTemplate>()
            .eq(AiScriptTemplate::getTenantId, currentTenantId())
            .eq(AiScriptTemplate::getCreateBy, currentUserId()));
        if (existing != null && existing >= limit) {
            throw new BusinessException("自定义模板保存数量已达当前会员套餐上限");
        }
    }

    private boolean isPlatformTemplate(TemplateSaveDTO dto) {
        return dto == null || !StringUtils.hasText(dto.getTemplateSource()) || "平台模板".equals(dto.getTemplateSource().trim());
    }
}
