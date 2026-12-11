import type { Edge, Node } from '@xyflow/react';
import type { DirectorScene } from '../pages/Workspace/VisualCanvas/DirectorStudio/directorScene';
import type { CreativeResourceImage, CreativeResourceType, VoiceProfile } from './creativeResource';

export type WorkflowMode = 'image' | 'video';

export type WorkflowNodeKind =
  | 'storyboard'
  | 'scriptGenerator'
  | 'text'
  | 'character'
  | 'style'
  | 'effect'
  | 'scene'
  | 'director'
  | 'product'
  | 'categorySkill'
  | 'prompt'
  | 'image'
  | 'batchMaterial'
  | 'result'
  | 'video'
  | 'audio'
  | 'music'
  | 'voice'
  | 'editor'
  | 'export'
  | 'note';

export type WorkflowNodeStatus = 'idle' | 'queued' | 'running' | 'success' | 'failed';

export interface WorkflowReferenceMark {
  nodeId: string;
  nodeTitle: string;
  parts: string[];
}

export interface WorkflowUploadedReference {
  id: string;
  url: string;
  name: string;
  contentType: string;
}

export interface WorkflowScriptShot {
  number: number;
  scene: string;
  type?: string;
  duration?: string;
  line?: string;
  camera?: string;
  shotPrompt?: string;
  sellingPoint?: string;
}

export interface WorkflowSelectedAsset {
  id: string;
  name: string;
  type: 'character' | 'scene' | 'prop';
  previewUrl?: string;
  description?: string;
}

export interface WorkflowNodeData extends Record<string, unknown> {
  kind: WorkflowNodeKind;
  stage?: 'A' | 'B' | 'C' | 'D' | 'E';
  title: string;
  description: string;
  prompt?: string;
  outputText?: string;
  scriptId?: string;
  scriptName?: string;
  scriptCount?: number;
  scriptShots?: WorkflowScriptShot[];
  scriptSteps?: Record<string, boolean>;
  assetPicks?: Record<string, string[]>;
  assetRefs?: Record<string, string>;
  selectedAssets?: WorkflowSelectedAsset[];
  referenceUrls?: string[];
  shotPrompts?: Record<string, { imagePrompt?: string; videoPrompt?: string }>;
  /** Prevents a delayed whole-canvas autosave from replacing newer generated prompts. */
  promptsRevision?: number;
  /** Prevents a delayed whole-canvas autosave from replacing a completed node result. */
  resultRevision?: number;
  batchGroupId?: string;
  batchGroupKind?: 'storyboard' | 'video';
  batchGroupSize?: number;
  batchGroupSourceId?: string;
  shotNumber?: number;
  /** 执行失败时的错误信息 */
  errorMessage?: string;
  model?: string;
  aspectRatio?: string;
  resolution?: string;
  quality?: string;
  assetUrl?: string;
  outputUrl?: string;
  directorScene?: DirectorScene;
  referenceNodeIds?: string[];
  referenceLabels?: string[];
  referenceMarks?: WorkflowReferenceMark[];
  /** Uploaded image references for the current generation node. */
  uploadedReferences?: WorkflowUploadedReference[];
  /** Video frame roles are independent; generic references remain compatible with existing runners. */
  firstFrameNodeId?: string;
  lastFrameNodeId?: string;
  firstFrameLabel?: string;
  lastFrameLabel?: string;
  canvasPickState?: 'origin' | 'eligible' | 'selected';
  canvasPickMode?: 'reference' | 'mark';
  resourceId?: string;
  resourceName?: string;
  resourceMeta?: string;
  creativeResourceId?: string;
  type?: CreativeResourceType;
  resourcePrompt?: string;
  resourceNegativePrompt?: string;
  resourceConfig?: Record<string, unknown>;
  resourceGallery?: CreativeResourceImage[];
  /** A library character is imported as one independent image per resource node. */
  resourceViewLabel?: string;
  /** Cosmetic import-set identity only; deleting one member never cascades to siblings. */
  resourceBundleId?: string;
  resourceCoverUrl?: string;
  resourcePreviewVideoUrl?: string;
  skillCode?: string;
  renderMode?: string;
  category?: string;
  batchSize?: number;
  outputCount?: number;
  durationSeconds?: number;
  /** Original script duration used to trim the generated video precisely. */
  targetDurationSeconds?: number;
  generateAudio?: boolean;
  watermark?: boolean;
  format?: string;
  omniReferenceTaskType?: 'auto' | 'reference' | 'edit' | 'extend';
  serviceTier?: string;
  returnLastFrame?: boolean;
  executionExpiresAfter?: number;
  priority?: number;
  draft?: boolean;
  voice?: string;
  voiceProfile?: VoiceProfile;
  characterResourceId?: string;
  audioMode?: 'voice' | 'music';
  speed?: string;
  musicStyle?: string;
  language?: string;
  audioSampleRate?: string;
  audioFormat?: string;
  pitch?: number;
  volume?: number;
  autoLink?: boolean;
  negativePrompt?: string;
  seed?: number;
  cameraMove?: string;
  executionMode?: 'single' | 'batch';
  progress?: number;
  status: WorkflowNodeStatus;
  taskId?: string;
}

export type WorkflowNode = Node<WorkflowNodeData, 'workflow'>;
export type WorkflowEdge = Edge;

/** Normalize older node kinds that no longer match their current canvas role. */
export const normalizeLegacyAudioNode = (node: WorkflowNode): WorkflowNode => {
  if (node.data.batchGroupKind === 'storyboard' && node.data.kind === 'storyboard') {
    return {
      ...node,
      data: {
        ...node.data,
        kind: 'image',
        title: /^分镜\s*\d+$/.test(node.data.title) ? node.data.title.replace(/^分镜/, '分镜图片') : node.data.title,
      },
    };
  }
  if (node.data.kind !== 'music' && node.data.kind !== 'voice') return node;
  const audioMode = node.data.kind === 'music' ? 'music' : 'voice';
  return {
    ...node,
    data: {
      ...node.data,
      kind: 'audio',
      audioMode,
      title: audioMode === 'music' ? '背景音乐' : '旁白配音',
    },
  };
};

export interface WorkflowDocument {
  version: 3;
  projectId: string;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  updatedAt: string;
  /** True until the exact same graph has been acknowledged by the backend. */
  dirty?: boolean;
}

export interface WorkflowNodeDefinition {
  kind: WorkflowNodeKind;
  title: string;
  description: string;
  group: 'source' | 'creative' | 'generation' | 'utility';
}

export interface WorkflowRecord {
  id: string;
  projectId: string;
  name: string;
  mode: WorkflowMode;
  version: number;
  graphJson: string;
  updatedAt?: string;
}

export interface WorkflowValidation {
  valid: boolean;
  nodeCount: number;
  edgeCount: number;
  estimatedShotCount: number;
  estimatedVideoCount: number;
  errors: string[];
}

export interface WorkflowNodeRun {
  id: string;
  nodeId: string;
  nodeKind: string;
  skillCode?: string;
  skillVersion?: string;
  status: string;
  attempt: number;
  progress: number;
  outputJson?: string;
  errorCode?: string;
  errorMessage?: string;
  startedAt?: string;
  finishedAt?: string;
}

export interface WorkflowRun {
  id: string;
  projectId: string;
  workflowId?: string;
  workflowVersion: number;
  status: string;
  progress: number;
  totalNodes: number;
  completedNodes: number;
  failedNodes: number;
  cancelRequested: boolean;
  outputJson?: string;
  errorCode?: string;
  errorMessage?: string;
  startedAt?: string;
  finishedAt?: string;
  nodes: WorkflowNodeRun[];
}

export interface WorkflowRunEvent {
  type: string;
  runId: string;
  nodeId?: string;
  status?: string;
  progress?: number;
  message?: string;
  output?: Record<string, unknown>;
}

export interface WorkflowModelOption {
  providerId: string;
  providerType: string;
  providerName: string;
  platform?: string;
  model: string;
  /** 该模型支持的参数选项，例如 { resolution: ['1K','2K'], batchSize: [1,2,4] } */
  params?: Record<string, unknown>;
  /** 模型固定参数，showInCanvas 决定是否在画布参数面板展示 */
  modelParams?: Array<Record<string, unknown>>;
}

export const workflowNodeDefinitions: WorkflowNodeDefinition[] = [
  { kind: 'storyboard', title: '分镜脚本', description: '镜头、画面和对白', group: 'source' },
  { kind: 'scriptGenerator', title: '脚本', description: '生成或引用脚本，并拆成分镜', group: 'creative' },
  { kind: 'text', title: '文本', description: '输入提示词、文案或说明', group: 'creative' },
  { kind: 'character', title: '角色资源', description: '从角色库选择一致的人物形象', group: 'source' },
  { kind: 'style', title: '风格资源', description: '引用光影、质感与美术风格', group: 'source' },
  { kind: 'effect', title: '特效资源', description: '引用运镜与特效提示词模板', group: 'source' },
  { kind: 'scene', title: '场景设定', description: '空间、光线与氛围', group: 'source' },
  { kind: 'director', title: '导演台', description: '3D 布景、角色与机位预演', group: 'creative' },
  { kind: 'product', title: '产品素材', description: '商品图与关键卖点', group: 'source' },
  { kind: 'categorySkill', title: '品类场景 Skill', description: '调用品类知识与场景生成插件', group: 'creative' },
  { kind: 'prompt', title: '分镜 AI 提示词', description: '把脚本拆成可执行镜头提示词', group: 'creative' },
  { kind: 'image', title: '产品场景图', description: '生成一致的产品场景图套装', group: 'generation' },
  { kind: 'batchMaterial', title: '批量品类素材', description: '批量生产通用品类视频镜头', group: 'generation' },
  { kind: 'result', title: '图片结果', description: '选择并继续创作', group: 'generation' },
  { kind: 'video', title: '卖点视频素材', description: '按分镜提示词生成镜头素材', group: 'generation' },
  { kind: 'audio', title: '音频节点', description: '生成旁白配音或背景音乐', group: 'generation' },
  { kind: 'music', title: '音乐模型（旧节点）', description: '兼容历史音乐节点', group: 'generation' },
  { kind: 'voice', title: '配音模型（旧节点）', description: '兼容历史配音节点', group: 'generation' },
  { kind: 'editor', title: 'AI 剪辑组装', description: '按分镜从素材池组装多条视频', group: 'generation' },
  { kind: 'export', title: '批量成片', description: '渲染并导出 10–20 条成片', group: 'generation' },
  { kind: 'note', title: '文本', description: '直接输入或承接上游文本', group: 'utility' },
];

export const createWorkflowNodeData = (kind: WorkflowNodeKind): WorkflowNodeData => {
  const definition = workflowNodeDefinitions.find((item) => item.kind === kind);
  const defaults: Partial<Record<WorkflowNodeKind, Partial<WorkflowNodeData>>> = {
    storyboard: { stage: 'C', prompt: '前 3 秒建立痛点，中段演示核心卖点，结尾给出购买理由与行动指令。' },
    scriptGenerator: {
      durationSeconds: 30,
      prompt: '',
    },
    text: { prompt: '' },
    character: { stage: 'B', skillCode: 'resource.character' },
    style: { stage: 'A', skillCode: 'resource.style' },
    effect: { stage: 'D', skillCode: 'resource.effect' },
    scene: { stage: 'A', prompt: '选择与产品品类和受众匹配的真实使用场景，保持统一光线与美术风格。' },
    director: { stage: 'A', aspectRatio: '16:9', skillCode: 'resource.director' },
    product: { stage: 'A', prompt: '保持产品结构、包装文字、Logo 与品牌颜色准确。' },
    categorySkill: {
      stage: 'A',
      category: '美妆个护',
      skillCode: 'category-scene-v1',
      renderMode: 'AI 场景合成',
      prompt: '读取产品卖点与品类规则，规划场景、机位、道具、光线和展示动作。',
    },
    prompt: {
      stage: 'D',
      model: '商业分镜提示词模型',
      prompt: '结合脚本、模特和场景图，为每个镜头输出主体、动作、运镜、光线、时长与负面提示词。',
    },
    image: {
      stage: 'A',
      aspectRatio: '16:9',
      quality: '高画质',
      resolution: '4K',
      batchSize: 1,
      executionMode: 'batch',
      prompt: '',
    },
    batchMaterial: {
      stage: 'D',
      model: '通用品类视频模型',
      aspectRatio: '9:16',
      batchSize: 100,
      durationSeconds: 3,
      executionMode: 'batch',
      prompt: '覆盖产品特写、手持展示、使用过程、成分质感、生活场景和转场空镜。',
    },
    result: {},
    video: {
      stage: 'D',
      aspectRatio: '9:16',
      resolution: '720p',
      batchSize: 1,
      durationSeconds: 8,
      generateAudio: true,
      format: 'mp4',
      watermark: false,
      omniReferenceTaskType: 'auto',
      serviceTier: 'default',
      returnLastFrame: false,
      draft: false,
      executionMode: 'batch',
      prompt: '镜头运动自然，产品主体稳定，不改变包装文字、Logo 与结构。',
    },
    audio: {
      stage: 'E',
      audioMode: 'voice',
      voice: '',
      speed: '1.05x',
      audioFormat: 'mp3',
      audioSampleRate: '24k',
      musicStyle: '轻快高级 / 120 BPM',
      durationSeconds: 30,
      prompt: '读取脚本中的旁白与口播文本，按镜头时长自动调整停顿和语速。',
    },
    music: {
      stage: 'E',
      musicStyle: '轻快高级 / 120 BPM',
      durationSeconds: 30,
      prompt: '前 3 秒有抓人的节奏点，中段稳定推进，结尾保留品牌落版空间。',
    },
    voice: {
      stage: 'E',
      voice: '',
      speed: '1.05x',
      audioFormat: 'mp3',
      audioSampleRate: '24k',
      prompt: '读取脚本中的旁白与口播文本，按镜头时长自动调整停顿和语速。',
    },
    editor: {
      stage: 'E',
      model: 'AI 智能剪辑引擎',
      aspectRatio: '9:16',
      resolution: '1080P',
      outputCount: 15,
      executionMode: 'batch',
      prompt: '依据分镜脚本匹配镜头，自动完成节奏、转场、字幕、音乐卡点和卖点强调。',
    },
    export: {
      stage: 'E',
      aspectRatio: '9:16',
      resolution: '1080P',
      outputCount: 15,
      executionMode: 'batch',
    },
    note: { prompt: '创作便签' },
  };

  return {
    kind,
    title: definition?.title || '工作流节点',
    description: definition?.description || '配置节点内容',
    status: 'idle',
    ...defaults[kind],
  };
};
