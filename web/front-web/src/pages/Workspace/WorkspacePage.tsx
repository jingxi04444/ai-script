import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { message } from 'antd';
import {
  LeftOutlined,
  EditOutlined,
  CheckCircleOutlined,
  InfoCircleOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlusCircleOutlined,
  FileExcelOutlined,
  SaveOutlined,
  CrownOutlined,
  FileTextOutlined,
  HighlightOutlined,
  FolderOutlined,
} from '@ant-design/icons';
import HomeRail from '../../components/Layout/HomeRail';
import BriefDialog from '../../components/Modal/BriefDialog';
import BriefDetectionDialog from '../../components/Modal/BriefDetectionDialog';
import UploadDialog from '../../components/Modal/UploadDialog';
import { projectApi } from '../../api/project';
import { membershipApi } from '../../api/membership';
import { siteApi } from '../../api/site';
import { useWorkspaceStore, steps, type ScriptMode, type StepKey } from '../../stores/workspaceStore';
import SellingPointsPanel from './SellingPoints/SellingPointsPanel';
import type { SellingPointsPanelRef } from './SellingPoints/SellingPointsPanel';
import type { Brief } from '../../types/brief';
import { defaultPointOperationCosts, type PointOperationCosts } from '../../types/membership';
import { createOperationRequestNo } from '../../utils/operationRequest';
import ScriptGeneratorPanel from './ScriptGenerator/ScriptGeneratorPanel';
import StoryboardPanel from './Storyboard/StoryboardPanel';
import DevelopmentPanel from './Development/DevelopmentPanel';
import VisualCanvasPanel from './VisualCanvas/VisualCanvasPanel';
import ScenePlanningPanel from './ScenePlanning/ScenePlanningPanel';
import './workspace-page.css';

const isWorkspaceStep = (value: string | null): value is StepKey => !!value && steps.some((step) => step.id === value);
const isScriptMode = (value: string | null): value is ScriptMode => value === 'viral' || value === 'template' || value === 'original' || value === 'mine' || value === 'product' || value === 'product-dimension';

interface ScriptModeVisual {
  key: ScriptMode;
  headerLabel?: string;
  iconUrl?: string;
}

interface BriefDetectionSession {
  brief: Brief;
  requestNo: string;
}

const WorkspacePage = () => {
  const navigate = useNavigate();
  const { projectId: routeProjectId } = useParams<{ projectId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const {
    projectId,
    setProject,
    activeStep,
    setActiveStep,
    setScriptMode,
    projectTitle,
    setProjectTitle,
    isEditingTitle,
    setIsEditingTitle,
    isStepsCollapsed,
    toggleStepsCollapsed,
    goNext,
    reset,
  } = useWorkspaceStore();

  const [titleDraft, setTitleDraft] = useState(projectTitle);
  const [productName, setProductName] = useState('');
  const [briefDialog, setBriefDialog] = useState(false);
  const [briefDetectionSession, setBriefDetectionSession] = useState<BriefDetectionSession | null>(null);
  const [uploadDialog, setUploadDialog] = useState(false);
  const [briefRefreshKey, setBriefRefreshKey] = useState(0);
  const [isSavingTitle, setIsSavingTitle] = useState(false);
  const [scriptModeVisuals, setScriptModeVisuals] = useState<ScriptModeVisual[]>([]);
  const [operationCosts, setOperationCosts] = useState<PointOperationCosts>(defaultPointOperationCosts);
  const sellingPointsRef = useRef<SellingPointsPanelRef>(null);
  const isSavingTitleRef = useRef(false);
  const activeIndex = steps.findIndex((s) => s.id === activeStep);
  const activeStepInfo = steps[activeIndex];
  const scriptModeParam = searchParams.get('scriptMode');
  const activeScriptMode = isScriptMode(scriptModeParam) ? scriptModeParam : null;
  const requestedBriefId = searchParams.get('briefId');
  const editingScriptId = searchParams.get('editScriptId');
  const briefOrigin = searchParams.get('briefOrigin');
  const assetBriefProjectId = searchParams.get('assetProjectId');
  const queryProjectId = searchParams.get('projectId');
  const currentProjectId = routeProjectId || queryProjectId || projectId;
  const visualView = searchParams.get('visualView') === 'canvas' ? 'canvas' : 'plan';
  const isAssetBriefDetail = briefOrigin === 'assets'
    && searchParams.get('briefDialog') === '1'
    && !!requestedBriefId;
  const workspaceMainClass = [
    'workspace-main',
    activeStep === 'script-generator' ? 'script-workspace-main' : '',
    activeStep === 'selling-points' ? 'selling-workspace-main' : '',
    activeStep === 'storyboard' ? 'storyboard-workspace-main' : '',
    (activeStep === 'visual' && visualView === 'canvas') || activeStep === 'video' ? 'visual-canvas-workspace-main' : '',
    activeStep === 'visual' && visualView === 'plan' ? 'scene-planning-workspace-main' : '',
  ].filter(Boolean).join(' ');
  const activeScriptModeVisual = scriptModeVisuals.find((item) => item.key === activeScriptMode);

  useEffect(() => {
    siteApi.getConfig().then((config) => {
      if (!config.scriptVisualConfig?.trim()) return;
      try {
        const parsed = JSON.parse(config.scriptVisualConfig) as { modeItems?: ScriptModeVisual[] };
        setScriptModeVisuals(Array.isArray(parsed.modeItems) ? parsed.modeItems : []);
      } catch {
        setScriptModeVisuals([]);
      }
    }).catch(() => setScriptModeVisuals([]));
  }, []);

  useEffect(() => {
    let active = true;
    const loadOperationCosts = (showError = false) => {
      membershipApi.pointOperationCosts()
        .then((costs) => {
          if (active) setOperationCosts(costs);
        })
        .catch(() => {
          if (active && showError) message.error('水滴费用加载失败，请刷新页面重试');
        });
    };
    loadOperationCosts(true);
    const refreshOnFocus = () => loadOperationCosts(false);
    window.addEventListener('focus', refreshOnFocus);
    window.addEventListener('operation-costs:refresh', refreshOnFocus);
    return () => {
      active = false;
      window.removeEventListener('focus', refreshOnFocus);
      window.removeEventListener('operation-costs:refresh', refreshOnFocus);
    };
  }, []);
  const saveProjectTitle = async () => {
    if (isSavingTitleRef.current) return;
    const nextTitle = titleDraft.trim();
    if (!nextTitle) {
      setTitleDraft(projectTitle);
      setIsEditingTitle(false);
      return;
    }
    if (nextTitle === projectTitle) {
      setIsEditingTitle(false);
      return;
    }
    setProjectTitle(nextTitle);
    setIsEditingTitle(false);
    if (!projectId) return;

    isSavingTitleRef.current = true;
    setIsSavingTitle(true);
    try {
      const updated = await projectApi.update(projectId, { name: nextTitle });
      setProject({ id: updated.id, title: updated.name });
      setTitleDraft(updated.name);
      message.success('项目名称已保存');
    } catch {
      setProjectTitle(projectTitle);
      setTitleDraft(projectTitle);
      message.error('项目名称保存失败');
    } finally {
      isSavingTitleRef.current = false;
      setIsSavingTitle(false);
    }
  };

  const handleStepChange = (step: StepKey) => {
    setActiveStep(step);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('step', step);
    if (step !== 'visual') nextParams.delete('visualView');
    if (currentProjectId) nextParams.set('projectId', currentProjectId);
    setSearchParams(nextParams, { replace: true });
  };

  const setVisualView = (view: 'plan' | 'canvas') => {
    const nextParams = new URLSearchParams(searchParams);
    if (view === 'canvas') nextParams.set('visualView', 'canvas');
    else nextParams.delete('visualView');
    setSearchParams(nextParams, { replace: true });
  };

  const handleBackToScriptPicker = () => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('step', 'script-generator');
    nextParams.delete('scriptMode');
    nextParams.delete('editScriptId');
    nextParams.delete('returnStep');
    if (currentProjectId) nextParams.set('projectId', currentProjectId);
    setSearchParams(nextParams, { replace: true });
    setActiveStep('script-generator');
  };

  const handleNextStep = () => {
    const nextStep = steps[activeIndex + 1];
    if (nextStep) handleStepChange(nextStep.id);
    else goNext();
  };

  useEffect(() => {
    if (isAssetBriefDetail) return;
    const id = routeProjectId || queryProjectId;
    if (!id) {
      if (projectId) {
        reset();
        setTitleDraft('未命名项目');
        setProductName('');
      }
      return;
    }
    if (!id || id === projectId) return;
    projectApi.getById(id).then((project) => {
      setProject({ id: project.id, title: project.name });
      setTitleDraft(project.name);
    }).catch(() => message.warning('项目详情加载失败'));
  }, [isAssetBriefDetail, projectId, queryProjectId, reset, routeProjectId, setProject]);

  useEffect(() => {
    const step = searchParams.get('step');
    if (isWorkspaceStep(step) && step !== activeStep) {
      setActiveStep(step);
    }
  }, [activeStep, searchParams, setActiveStep]);

  useEffect(() => {
    if (searchParams.get('briefDialog') === '1' && searchParams.get('step') === 'selling-points') {
      setBriefDialog(true);
    }
  }, [searchParams]);

  useEffect(() => {
    if (!activeScriptMode) return;
    setScriptMode(activeScriptMode);
  }, [activeScriptMode, setScriptMode]);

  const ensureProjectId = async (fallbackTitle?: string) => {
    const resolvedProjectId = routeProjectId || searchParams.get('projectId') || projectId;
    if (resolvedProjectId) return resolvedProjectId;
    const nextTitle = projectTitle.trim() && projectTitle.trim() !== '未命名项目'
      ? projectTitle.trim()
      : fallbackTitle?.trim();
    if (!nextTitle || nextTitle === '未命名项目') {
      throw new Error('请先填写项目名称');
    }
    const created = await projectApi.create({
      name: nextTitle,
      category: '产品介绍',
      status: 'active',
    });
    setProject({ id: created.id, title: created.name });
    setTitleDraft(created.name);
    setSearchParams({ projectId: created.id, step: activeStep }, { replace: true });
    return created.id;
  };

  const ensureNamedProjectId = async () => {
    const nextTitle = projectTitle.trim();
    if (!nextTitle || nextTitle === '未命名项目') {
      throw new Error('请先填写项目名称，再导入卖点');
    }
    if (projectId) return projectId;
    return ensureProjectId();
  };

  const returnToAssetBriefs = () => {
    const returnProjectId = assetBriefProjectId || currentProjectId;
    navigate(returnProjectId
      ? `/assets?briefProjectId=${encodeURIComponent(returnProjectId)}`
      : '/assets');
  };

  const renderPanel = () => {
    switch (activeStep) {
      case 'selling-points':
        return <SellingPointsPanel ref={sellingPointsRef} projectId={currentProjectId || null} productName={productName} ensureProjectId={ensureProjectId} operationCosts={operationCosts} onBriefDetect={(currentBrief) => setBriefDetectionSession(currentBrief ? { brief: currentBrief, requestNo: createOperationRequestNo('brief_detect') } : null)} onUpload={() => setUploadDialog(true)} onProductNameLoaded={setProductName} />;
      case 'script-generator':
        return <ScriptGeneratorPanel projectId={currentProjectId || null} ensureProjectId={ensureProjectId} operationCosts={operationCosts} />;
      case 'storyboard':
        return (
          <>
            <StoryboardPanel projectId={currentProjectId || null} onPolishScript={(mode, scriptId) => {
              setScriptMode(mode);
              const nextParams = new URLSearchParams(searchParams);
              nextParams.set('step', 'storyboard');
              nextParams.set('scriptMode', mode);
              nextParams.set('editScriptId', scriptId);
              nextParams.set('returnStep', 'storyboard');
              if (currentProjectId) nextParams.set('projectId', currentProjectId);
              setSearchParams(nextParams, { replace: true });
            }} />
            {editingScriptId && (
              <ScriptGeneratorPanel dialogOnly projectId={currentProjectId || null} ensureProjectId={ensureProjectId} operationCosts={operationCosts} />
            )}
          </>
        );
      case 'visual':
        return visualView === 'canvas'
          ? <VisualCanvasPanel mode="image" projectId={currentProjectId || null} projectTitle={projectTitle} ensureProjectId={ensureProjectId} />
          : <ScenePlanningPanel key={currentProjectId || 'draft'} projectId={currentProjectId || null} projectTitle={projectTitle} />;
      case 'video':
        return <VisualCanvasPanel mode="video" projectId={currentProjectId || null} projectTitle={projectTitle} ensureProjectId={ensureProjectId} />;
      case 'preview':
        return <DevelopmentPanel featureName="视频预览" />;
      default:
        return (
          <div className="generic-step">
            <div>
              <h2>{activeStepInfo?.name}</h2>
              <p>{activeStepInfo?.desc}</p>
            </div>
          </div>
        );
    }
  };

  if (isAssetBriefDetail) {
    return (
      <BriefDialog
        projectId={currentProjectId}
        ensureProjectId={ensureProjectId}
        initialBriefId={requestedBriefId}
        onBack={returnToAssetBriefs}
        refreshKey={briefRefreshKey}
        onClose={returnToAssetBriefs}
      />
    );
  }

  return (
    <main className={isStepsCollapsed ? 'workspace-shell steps-collapsed' : 'workspace-shell'}>
      <HomeRail
        activeLabel="制作大片"
        onCreate={() => {
          reset();
          setProductName('');
          setTitleDraft('未命名项目');
          navigate('/workspace?step=selling-points');
        }}
        onHome={() => navigate('/home')}
        onProjects={() => navigate('/projects')}
        onAssets={() => navigate('/assets')}
      />

      <aside className="workspace-sidebar">
        <header className="project-step-head">
          <button className="project-back" aria-label="返回" onClick={() => navigate('/home')}>
            <LeftOutlined />
          </button>
          {isEditingTitle ? (
            <input
              className="project-title-inline-input"
              value={titleDraft}
              autoFocus
              disabled={isSavingTitle}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => { void saveProjectTitle(); }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveProjectTitle();
                if (e.key === 'Escape') {
                  setTitleDraft(projectTitle);
                  setIsEditingTitle(false);
                }
              }}
            />
          ) : (
            <>
              <span className="project-title-text">{projectTitle}</span>
              <button
                className="project-title-edit-button"
                aria-label="编辑项目名称"
                onClick={() => {
                  setTitleDraft(projectTitle);
                  setIsEditingTitle(true);
                }}
              >
                <EditOutlined />
              </button>
            </>
          )}
        </header>
        <nav aria-label="脚本生成步骤">
          {steps.map((step, index) => (
            <button
              key={step.id}
              className={step.id === activeStep ? 'active' : index < activeIndex ? 'done' : ''}
              onClick={() => handleStepChange(step.id)}
            >
              <span>{index + 1}</span>
              <strong>{step.name}</strong>
              <i>{index < activeIndex ? <CheckCircleOutlined /> : <InfoCircleOutlined />}</i>
            </button>
          ))}
        </nav>
      </aside>

      <section className={workspaceMainClass}>
        <button
          className={isStepsCollapsed ? 'step-collapse-toggle collapsed' : 'step-collapse-toggle'}
          aria-label={isStepsCollapsed ? '展开重点步骤' : '收缩重点步骤'}
          onClick={toggleStepsCollapsed}
        >
          {isStepsCollapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
        </button>

        <div className="creation-topbar">
          {activeStep === 'selling-points' && (
            <>
              <input aria-label="产品名称" value={productName} onChange={(e) => setProductName(e.target.value)} placeholder="请输入产品名称" />
              <button className="brief-top-button" onClick={() => setBriefDialog(true)}>
                <PlusCircleOutlined />Brief
              </button>
              <button className="outline-action-button" onClick={() => setUploadDialog(true)}>
                <FileExcelOutlined />上传卖点
              </button>
              <button className="outline-action-button green" onClick={() => sellingPointsRef.current?.save()}>
                <SaveOutlined />保存
              </button>
            </>
          )}
          {activeStep === 'script-generator' && (
            <>
              {activeScriptMode ? (
                <div className="script-mode-nav script-mode-nav-single" aria-label="当前创作方式">
                  {activeScriptMode === 'viral' && <button className="active" type="button">{activeScriptModeVisual?.iconUrl ? <img src={activeScriptModeVisual.iconUrl} alt="" /> : <CrownOutlined />}<span>{activeScriptModeVisual?.headerLabel || '爆款复刻'}</span></button>}
                  {activeScriptMode === 'template' && <button className="active" type="button">{activeScriptModeVisual?.iconUrl ? <img src={activeScriptModeVisual.iconUrl} alt="" /> : <FileTextOutlined />}<span>{activeScriptModeVisual?.headerLabel || '脚本模板库'}</span></button>}
                  {activeScriptMode === 'original' && <button className="active" type="button">{activeScriptModeVisual?.iconUrl ? <img src={activeScriptModeVisual.iconUrl} alt="" /> : <HighlightOutlined />}<span>{activeScriptModeVisual?.headerLabel || 'AI原创'}</span></button>}
                  {activeScriptMode === 'mine' && <button className="active" type="button">{activeScriptModeVisual?.iconUrl ? <img src={activeScriptModeVisual.iconUrl} alt="" /> : <FolderOutlined />}<span>{activeScriptModeVisual?.headerLabel || '我的模板库'}</span></button>}
                  {(activeScriptMode === 'product' || activeScriptMode === 'product-dimension') && <button className="active" type="button"><FileTextOutlined /><span>产品维度脚本</span></button>}
                </div>
              ) : (
                <div className="script-mode-entry-tip">请选择一种创作方式，开始进入脚本生成</div>
              )}
              {activeScriptMode && (
                <button className="outline-action-button script-picker-back-button" onClick={handleBackToScriptPicker}>
                  <LeftOutlined />返回选择页
                </button>
              )}
            </>
          )}
          {activeStep === 'storyboard' && (
            <>
              <button className="outline-action-button" onClick={() => { setScriptMode('original'); handleStepChange('script-generator'); message.success('已进入 AI原创，可新增脚本'); }}>
                <PlusCircleOutlined />新增脚本
              </button>
            </>
          )}
          {activeStep === 'visual' && (
            <div className="scene-planning-view-switch" role="tablist" aria-label="第 4 步工作视图">
              <button type="button" role="tab" aria-selected={visualView === 'plan'} className={visualView === 'plan' ? 'active' : ''} onClick={() => setVisualView('plan')}>场景规划</button>
              <button type="button" role="tab" aria-selected={visualView === 'canvas'} className={visualView === 'canvas' ? 'active' : ''} onClick={() => setVisualView('canvas')}>画布制作</button>
            </div>
          )}
          {(activeStep === 'visual' || activeStep === 'video') && activeIndex > 0 && (
            <button className="previous-step-button" type="button" aria-label={`上一步：${steps[activeIndex - 1].name}`} title={`返回${steps[activeIndex - 1].name}`} onClick={() => handleStepChange(steps[activeIndex - 1].id)}>
              <LeftOutlined />上一步
            </button>
          )}
          <button className="next-step-button" onClick={handleNextStep}>
            下一步：{steps[activeIndex + 1]?.name || '完成'}
            {(activeStep === 'script-generator' || activeStep === 'storyboard') && <span>›</span>}
          </button>
        </div>

        <main className="workbench-card step-panel creation-panel workspace-step-panel">
          {renderPanel()}
        </main>
      </section>

      {briefDialog && (
        <BriefDialog
          projectId={currentProjectId}
          ensureProjectId={ensureProjectId}
          initialBriefId={requestedBriefId}
          onBack={briefOrigin === 'assets' ? returnToAssetBriefs : undefined}
          onNewProductDraft={() => {
            sellingPointsRef.current?.resetDraft();
            setProductName('');
          }}
          onApplyBrief={(brief) => {
            sellingPointsRef.current?.loadBrief(brief);
            setProductName(brief.productName || brief.name || '');
          }}
          refreshKey={briefRefreshKey}
          onClose={() => {
            setBriefDialog(false);
            if (searchParams.has('briefDialog') || searchParams.has('briefId')) {
              const nextParams = new URLSearchParams(searchParams);
              nextParams.delete('briefDialog');
              nextParams.delete('briefId');
              nextParams.delete('briefOrigin');
              nextParams.delete('assetProjectId');
              setSearchParams(nextParams, { replace: true });
            }
          }}
        />
      )}
      {briefDetectionSession && (
        <BriefDetectionDialog
          brief={briefDetectionSession.brief}
          requestNo={briefDetectionSession.requestNo}
          operationCosts={operationCosts}
          onClose={() => setBriefDetectionSession(null)}
          onApplyOptimized={async (patch) => {
            await sellingPointsRef.current?.applyBriefPatch(patch);
            setBriefDetectionSession(null);
          }}
        />
      )}
      {uploadDialog && (
        <UploadDialog
          ensureProjectId={ensureNamedProjectId}
          onClose={() => setUploadDialog(false)}
          onImported={(briefs) => {
            const firstBrief = briefs[0];
            setBriefRefreshKey((key) => key + 1);
            if (firstBrief) {
              sellingPointsRef.current?.loadBrief(firstBrief);
              setProductName(firstBrief.productName || firstBrief.name || '');
            }
          }}
        />
      )}
    </main>
  );
};

export default WorkspacePage;
