import { Fragment, memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { message } from 'antd';
import api from '../../../api/request';
import { fileApi } from '../../../api/asset';
import CanvasIcon from './CanvasIcon';
import CharacterPickerDialog, { type CharacterPickerOption } from './CharacterPickerDialog';
import { Handle, NodeToolbar, Position, type NodeProps } from '@xyflow/react';
import { workflowApi } from '../../../api/workflow';
import { ttsApi, type VoiceProviderCatalog } from '../../../api/tts';
import { config } from '../../../config';
import { useWorkflowStore } from '../../../stores/workflowStore';
import type { WorkflowModelOption, WorkflowNode, WorkflowNodeData, WorkflowNodeKind, WorkflowNodeStatus } from '../../../types/workflow';
import { creativeResourceLabels, isCreativeResourceType } from '../../../types/creativeResource';
import './director-node.css';
import './CreativeLibrary/creative-resource-library.css';
import './template-resource-node.css';
import './character-image-node.css';
import './node-editors.css';
import NodeAdvancedSettings from './NodeAdvancedSettings';
import ScriptWorkbench from './ScriptWorkbench';
import VideoAssetToolbar from './VideoAssetToolbar';
import VideoParameterSelector from './VideoParameterSelector';
import VoicePickerDialog from './VoicePickerDialog';
import { useEditorPopover } from './useEditorPopover';
import { referenceSelectionPatch, type FrameRole } from '../../../utils/workflowReferences';
import { formatModelLabel } from '../../../utils/modelLabel';

const nodeIcons: Record<WorkflowNodeKind, React.ReactNode> = {
  storyboard: <CanvasIcon name="FileTextOutlined" />,
  scriptGenerator: <CanvasIcon name="FileTextOutlined" />,
  text: <CanvasIcon name="FileTextOutlined" />,
  character: <CanvasIcon name="UserOutlined" />,
  style: <CanvasIcon name="BgColorsOutlined" />,
  effect: <CanvasIcon name="ThunderboltOutlined" />,
  scene: <CanvasIcon name="AppstoreOutlined" />,
  director: <CanvasIcon name="VideoCameraOutlined" />,
  product: <CanvasIcon name="ProductOutlined" />,
  categorySkill: <CanvasIcon name="ThunderboltOutlined" />,
  prompt: <CanvasIcon name="HighlightOutlined" />,
  image: <CanvasIcon name="FileImageOutlined" />,
  batchMaterial: <CanvasIcon name="PlaySquareOutlined" />,
  result: <CanvasIcon name="CheckCircleFilled" />,
  video: <CanvasIcon name="VideoCameraOutlined" />,
  audio: <CanvasIcon name="SoundOutlined" />,
  music: <CanvasIcon name="SoundOutlined" />,
  voice: <CanvasIcon name="AudioOutlined" />,
  editor: <CanvasIcon name="ScissorOutlined" />,
  export: <CanvasIcon name="CloudDownloadOutlined" />,
  note: <CanvasIcon name="PushpinOutlined" />,
};

const statusCopy: Record<WorkflowNodeStatus, string> = {
  idle: '待执行',
  queued: '队列中',
  running: '执行中',
  success: '已完成',
  failed: '失败',
};

const resourceKinds = new Set<WorkflowNodeKind>([
  'storyboard',
  'scriptGenerator',
  'character',
  'style',
  'effect',
  'scene',
  'product',
  'categorySkill',
  'prompt',
  'batchMaterial',
  'result',
  'editor',
  'export',
  'note',
]);

const editorKinds = new Set<WorkflowNodeKind>(['text', 'image', 'video', 'audio', 'music', 'voice', 'prompt', 'storyboard', 'note']);

const outputKinds = new Set<WorkflowNodeKind>(['batchMaterial', 'result', 'editor', 'export']);

const nodeRole = (kind: WorkflowNodeKind) => {
  if (kind === 'director') return { key: 'director', label: '3D 工作台' } as const;
  if (editorKinds.has(kind)) return { key: 'creator', label: '创作' } as const;
  if (outputKinds.has(kind)) return { key: 'output', label: '输出' } as const;
  return { key: 'resource', label: '资源' } as const;
};

export const isWorkflowEditorKind = (kind: WorkflowNodeKind) => editorKinds.has(kind);

const mediaKinds = new Set<WorkflowNodeKind>(['image', 'video', 'batchMaterial', 'result']);
const visualResourceKinds = new Set<WorkflowNodeKind>(['product', 'scene', 'character']);
const MAX_IMAGE_REFERENCES = 4;
const MAX_IMAGE_REFERENCE_SIZE = 20 * 1024 * 1024;

const numberValue = (value: string, fallback: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

const statusIcon = (status: WorkflowNodeStatus) => {
  if (status === 'queued' || status === 'running') return <CanvasIcon name="LoadingOutlined" spin />;
  if (status === 'success') return <CanvasIcon name="CheckCircleFilled" />;
  if (status === 'failed') return <CanvasIcon name="ExclamationCircleFilled" />;
  return <span className="workflow-status-dot" />;
};

const nodeMetric = (data: WorkflowNodeData) => {
  if (data.kind === 'categorySkill') return data.renderMode || 'AI 场景合成';
  if (data.kind === 'image') return `${data.batchSize || 1} 张图片`;
  if (data.kind === 'video') return `${data.batchSize || 1} 个视频镜头`;
  if (data.kind === 'batchMaterial') return `${data.batchSize || 100} 个品类镜头`;
  if (data.kind === 'audio') return data.audioMode === 'music'
    ? data.musicStyle || '背景音乐'
    : data.voiceProfile?.displayName || data.voice || '旁白配音';
  if (data.kind === 'music') return data.musicStyle || '商业音乐';
  if (data.kind === 'voice') return data.voice || '自然口播';
  if (data.kind === 'editor' || data.kind === 'export') return `${data.outputCount || 15} 条成片`;
  return data.description;
};

interface EditorBodyProps {
  nodeId: string;
  data: WorkflowNodeData;
  isBusy: boolean;
  onChange: (patch: Partial<WorkflowNodeData>) => void;
  onRun: () => void;
  onStartCanvasSelection: (mode: 'reference' | 'mark', role?: 'firstFrame' | 'lastFrame') => void;
}

const ReferenceStrip = ({
  nodeId,
  data,
  video = false,
  audio = false,
  onChange,
  onStartCanvasSelection,
}: {
  nodeId?: string;
  data: WorkflowNodeData;
  video?: boolean;
  audio?: boolean;
  onChange: (patch: Partial<WorkflowNodeData>) => void;
  onStartCanvasSelection: EditorBodyProps['onStartCanvasSelection'];
}) => {
  const canvasNodes = useWorkflowStore((state) => state.nodes);
  const removeReferenceConnection = useWorkflowStore((state) => state.removeReferenceConnection);
  const imageFileInputRef = useRef<HTMLInputElement>(null);
  const [uploadingImages, setUploadingImages] = useState(false);
  const referenceLabels = data.referenceLabels || [];
  const referenceMarks = data.referenceMarks || [];
  const uploadedReferences = data.uploadedReferences || [];
  const syncedReferenceUrls = data.batchGroupSourceId && Array.isArray(data.referenceUrls)
    ? data.referenceUrls.filter((url): url is string => typeof url === 'string' && Boolean(url))
    : [];
  const frameEntries: Array<{ label: string; index: number; role?: FrameRole }> = video ? [
    ...(data.firstFrameNodeId ? [{ label: data.firstFrameLabel || '首帧', index: (data.referenceNodeIds || []).indexOf(data.firstFrameNodeId), role: 'firstFrame' as const }] : []),
    ...(data.lastFrameNodeId ? [{ label: data.lastFrameLabel || '尾帧', index: (data.referenceNodeIds || []).indexOf(data.lastFrameNodeId), role: 'lastFrame' as const }] : []),
  ] : [];
  const referenceEntries = [...frameEntries, ...referenceLabels.map((label, index) => ({ label, index, role: undefined })).filter(item => !video || ![data.firstFrameNodeId, data.lastFrameNodeId].includes(data.referenceNodeIds?.[item.index]))];
  const hasReferences = Boolean(
    syncedReferenceUrls.length
    || data.assetUrl
    || uploadedReferences.length
    || referenceLabels.length
    || referenceMarks.length
  );

  const uploadImageReferences = async (files: File[]) => {
    if (!files.length || uploadingImages) return;
    const current = data.uploadedReferences || [];
    const available = Math.max(0, MAX_IMAGE_REFERENCES - syncedReferenceUrls.length - current.length);
    if (!available) {
      message.warning(`最多引用 ${MAX_IMAGE_REFERENCES} 张图片`);
      return;
    }
    const accepted = files.filter((file) => {
      if (!file.type.startsWith('image/')) {
        message.warning(`${file.name} 不是支持的图片格式`);
        return false;
      }
      if (file.size > MAX_IMAGE_REFERENCE_SIZE) {
        message.warning(`${file.name} 超过 20MB`);
        return false;
      }
      return true;
    }).slice(0, available);
    if (!accepted.length) return;
    setUploadingImages(true);
    try {
      const uploaded = [];
      for (const file of accepted) {
        const result = await fileApi.upload(file, 'canvas-image-references');
        if (!result.url) throw new Error('上传未返回素材地址');
        uploaded.push({
          id: result.objectKey || `${Date.now()}-${file.name}`,
          url: result.url,
          name: result.fileName || file.name,
          contentType: result.contentType || file.type,
        });
      }
      onChange({ uploadedReferences: [...current, ...uploaded] });
      message.success(`已加入 ${uploaded.length} 张图片参考`);
    } catch (error) {
      message.error(error instanceof Error ? error.message : '图片参考上传失败，请重试');
    } finally {
      setUploadingImages(false);
    }
  };

  const removeReference = (index: number) => {
    const sourceId = data.referenceNodeIds?.[index];
    if (nodeId && sourceId) {
      removeReferenceConnection(nodeId, sourceId);
      return;
    }
    onChange({
      referenceNodeIds: (data.referenceNodeIds || []).filter((_, itemIndex) => itemIndex !== index),
      referenceLabels: referenceLabels.filter((_, itemIndex) => itemIndex !== index),
    });
  };

  const removeMark = (index: number) => {
    onChange({
      referenceMarks: referenceMarks.filter((_, itemIndex) => itemIndex !== index),
    });
  };

  return (
    <div className={`workflow-reference-strip${hasReferences ? ' has-asset' : ''}`}>
      {video && nodeId ? (
        <VideoAssetToolbar
          nodeId={nodeId}
          data={data}
          onChange={onChange}
          onStartCanvasSelection={onStartCanvasSelection}
        />
      ) : (
        <div className="workflow-reference-actions">
          <button type="button" className={referenceLabels.length ? 'selected' : ''} onClick={() => onStartCanvasSelection('reference')}>
            <CanvasIcon name="PlusOutlined" />参考
          </button>
          {data.kind === 'image' ? (
            <button type="button" disabled={uploadingImages} onClick={() => imageFileInputRef.current?.click()}>
              <CanvasIcon name="UploadOutlined" />{uploadingImages ? '上传中…' : '上传'}
            </button>
          ) : null}
          {!audio ? <button type="button" className={referenceMarks.length ? 'selected' : ''} onClick={() => onStartCanvasSelection('mark')}>
            <CanvasIcon name="TagsOutlined" />标记
          </button> : null}
          {data.kind === 'image' ? (
            <input
              ref={imageFileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              multiple
              hidden
              aria-label="上传图片参考"
              onChange={(event) => {
                const files = Array.from(event.target.files || []);
                event.target.value = '';
                void uploadImageReferences(files);
              }}
            />
          ) : null}
        </div>
      )}
      {hasReferences ? (
        <div className="workflow-reference-assets">
          {syncedReferenceUrls.length ? syncedReferenceUrls.map((url, index) => {
            const label = referenceLabels[index] || '参考资产';
            return (
              <div className="workflow-reference-item is-synced-resource" key={`${url}-${index}`}>
                <button type="button" className="workflow-reference-synced-thumb" title={label} aria-label={label}>
                  <img src={url} alt={label} loading="lazy" />
                </button>
              </div>
            );
          }) : null}
          {!syncedReferenceUrls.length && data.assetUrl ? (
            <div className="workflow-reference-item">
              <button type="button" className="workflow-reference-preview" onClick={() => onStartCanvasSelection('reference')} title="替换参考素材">
                <img src={data.assetUrl} alt="参考素材" />
                <span><CanvasIcon name="ProductOutlined" /></span>
                <em>{video ? '首帧' : '风格'}</em>
              </button>
              <button
                type="button"
                className="workflow-reference-remove"
                aria-label="移除参考素材"
                title="移除参考素材"
                onClick={() => onChange({ assetUrl: undefined })}
              >
                <CanvasIcon name="CloseOutlined" />
              </button>
            </div>
          ) : null}
          {uploadedReferences.map((reference) => (
            <div className="workflow-reference-item is-uploaded" key={reference.id}>
              <button type="button" className="workflow-reference-preview" title={reference.name}>
                <img src={reference.url} alt={reference.name} />
                <span><CanvasIcon name="UploadOutlined" /></span>
                <em>上传参考</em>
              </button>
              <button
                type="button"
                className="workflow-reference-remove"
                aria-label={`移除上传参考：${reference.name}`}
                title="移除上传参考"
                onClick={() => onChange({
                  uploadedReferences: uploadedReferences.filter((item) => item.id !== reference.id),
                })}
              >
                <CanvasIcon name="CloseOutlined" />
              </button>
            </div>
          ))}
          {!syncedReferenceUrls.length ? referenceEntries.map(({ label, index, role }) => {
            const sourceId = data.referenceNodeIds?.[index];
            const sourceNode = canvasNodes.find((node) => node.id === sourceId);
            const previewUrl = sourceNode?.data.resourceCoverUrl
              || sourceNode?.data.assetUrl
              || sourceNode?.data.outputUrl
              || sourceNode?.data.resourceGallery?.[0]?.url;
            return (
            <div className="workflow-reference-item" key={`${role || 'reference'}-${label}-${sourceId || index}`}>
              <button type="button" className={`workflow-reference-node-chip${video ? ' is-video-reference' : ''}`} onClick={() => onStartCanvasSelection('reference', role)}>
                {previewUrl ? <span className="workflow-reference-thumb"><img src={previewUrl} alt={label} loading="lazy" /></span> : <CanvasIcon name={audio ? 'SoundOutlined' : 'FileImageOutlined'} />}
                <span>{label}</span><em>{role === 'firstFrame' ? '首帧参考' : role === 'lastFrame' ? '尾帧参考' : '画布参考'}</em>
              </button>
              <button
                type="button"
                className="workflow-reference-remove"
                aria-label={`移除${role === 'firstFrame' ? '首帧参考' : role === 'lastFrame' ? '尾帧参考' : '参考'}：${label}`}
                title="移除参考"
                onClick={() => {
                  if (role) {
                    if (nodeId && sourceId) removeReferenceConnection(nodeId, sourceId, role);
                    else onChange(referenceSelectionPatch(data, [], id => data.referenceLabels?.[(data.referenceNodeIds || []).indexOf(id)] || '参考素材', role));
                    return;
                  }
                  removeReference(index);
                }}
              >
                <CanvasIcon name="CloseOutlined" />
              </button>
            </div>
          );}) : null}
          {referenceMarks.map((mark, index) => (
            <div className="workflow-reference-item" key={`${mark.nodeId}-${mark.parts.join('-')}`}>
              <button type="button" className="workflow-reference-node-chip is-mark" onClick={() => onStartCanvasSelection('mark')}>
                <CanvasIcon name="TagsOutlined" /><span>{mark.nodeTitle}</span><em>{mark.parts.join(' · ')}</em>
              </button>
              <button
                type="button"
                className="workflow-reference-remove"
                aria-label={`移除标记：${mark.nodeTitle}`}
                title="移除标记"
                onClick={() => removeMark(index)}
              >
                <CanvasIcon name="CloseOutlined" />
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
};

interface ModelOption {
  /** 展示名称，可能已去掉日期后缀 */
  name: string;
  /** 实际提交给供应商的模型标识；缺省时等于 name */
  value?: string;
  description: string;
  latency?: string;
  /** 该模型支持的参数选项，来自后台 config_json.params */
  params?: Record<string, unknown>;
  /** 模型固定参数，来自后台 config_json.model_params */
  modelParams?: Array<Record<string, unknown>>;
  providerId?: string;
  platform?: string;
}

/** 读取模型声明的参数可选值，未声明时使用画布默认值 */
const paramOptions = (option: ModelOption | undefined, key: string, fallback: string[]) => {
  const raw = option?.params?.[key];
  if (!Array.isArray(raw) || !raw.length) return fallback;
  const values = raw.map((item) => String(item)).filter(Boolean);
  return values.length ? values : fallback;
};

/** 模型参数里标记为“显示在画布”的行 */
const visibleModelParams = (option: ModelOption | undefined) => (option?.modelParams || []).filter((row) => {
  const value = row.value;
  const visible = row.showInCanvas === undefined || row.showInCanvas === true || String(row.showInCanvas) === 'true';
  return visible && value !== undefined && String(value).trim() !== '';
});

/** 输入值支持逗号分隔的多个候选 */
const paramValueOptions = (value: unknown) => String(value)
  .split(/[,，]/)
  .map((item) => item.trim())
  .filter(Boolean);

/** 后台参数字段与画布节点字段的映射，用于在未单独选择时保留节点已有默认值。 */
const nodeParamDefault = (data: WorkflowNodeData, key: string): unknown => {
  const defaults: Record<string, unknown> = {
    aspectRatio: data.aspectRatio,
    aspect_ratio: data.aspectRatio,
    ratio: data.aspectRatio,
    duration: data.durationSeconds ?? 8,
    durationSeconds: data.durationSeconds ?? 8,
    resolution: data.resolution || '720p',
    generateAudio: data.generateAudio ?? true,
    generate_audio: data.generateAudio === false ? 'false' : 'true',
    format: data.format || 'mp4',
    output_format: data.format || 'mp4',
    watermark: data.watermark ?? false,
    omni_reference_task_type: data.omniReferenceTaskType || 'auto',
    service_tier: data.serviceTier || 'default',
    return_last_frame: data.returnLastFrame ?? false,
    execution_expires_after: data.executionExpiresAfter,
    priority: data.priority,
    draft: data.draft ?? false,
    seed: data.seed,
    n: data.batchSize,
    batchSize: data.batchSize,
  };
  return defaults[key];
};

/** 只有一个取值的参数作为只读说明行 */
const canvasParamNote = (option: ModelOption | undefined) => {
  const rows = visibleModelParams(option).filter((row) => paramValueOptions(row.value).length < 2);
  if (!rows.length) return '';
  return '模型固定参数：' + rows
    .map((row) => `${String(row.name || row.field || '')} ${String(row.value)}`.trim())
    .join(' · ');
};

/** 有多个取值的参数在画布上渲染成下拉，选择结果按字段名覆盖默认值 */
const canvasParamGroups = (
  option: ModelOption | undefined,
  data: WorkflowNodeData,
  onChange: (patch: Partial<WorkflowNodeData>) => void,
): ParameterGroup[] => visibleModelParams(option)
  .map((row) => {
    const values = paramValueOptions(row.value);
    const key = String(row.field || row.name || '').trim();
    if (values.length < 2 || !key) return null;
    const currentMap = data.modelParams && typeof data.modelParams === 'object'
      ? data.modelParams as Record<string, unknown>
      : {};
    if (key === 'duration') {
      const target = Number(data.targetDurationSeconds || data.durationSeconds || 0);
      if (target > 0) {
        const targetValue = String(target);
        return {
          label: String(row.name || '单镜头时长'),
          value: targetValue,
          options: [
            { value: targetValue, label: `${targetValue} 秒（按镜号裁切）` },
            ...values
              .filter((value) => value !== targetValue)
              .map((value) => ({ value, label: `${value} 秒` })),
          ],
          onChange: (value: string) => {
            const seconds = numberValue(value, target);
            onChange({
              durationSeconds: seconds,
              targetDurationSeconds: seconds,
              modelParams: { ...currentMap, duration: value },
            });
          },
        } as ParameterGroup;
      }
    }
    const nodeDefault = nodeParamDefault(data, key);
    const preferred = currentMap[key] ?? (
      nodeDefault === undefined || nodeDefault === null ? values[0] : String(nodeDefault)
    );
    const current = values.includes(String(preferred)) ? String(preferred) : values[0];
    return {
      label: String(row.name || row.field || key),
      value: values.includes(current) ? current : values[0],
      options: values.map((value) => ({ value, label: value })),
      onChange: (value: string) => onChange({ modelParams: { ...currentMap, [key]: value } }),
    } as ParameterGroup;
  })
  .filter((group): group is ParameterGroup => Boolean(group));

/** 当前值若不在可选列表中，补到最前面，避免显示与实际不一致 */
const ensureCurrent = (values: string[], current: string) => (
  values.includes(current) ? values : [current, ...values]
);

/** 选择器与运行时统一用完整模型 ID，展示时才用 name */
const modelValueOf = (option: ModelOption) => option.value || option.name;

let modelCatalogRequest: Promise<WorkflowModelOption[]> | null = null;

const loadModelCatalog = () => {
  // 独立前端预览使用内置模型选项，避免将 Mock Token 发送到真实服务。
  if (config.useMock) return Promise.resolve([] as WorkflowModelOption[]);
  if (!modelCatalogRequest) {
    modelCatalogRequest = workflowApi.getModels().catch((error) => {
      modelCatalogRequest = null;
      throw error;
    });
  }
  return modelCatalogRequest;
};

const useProviderModelOptions = (providerTypes: string[], fallback: ModelOption[]) => {
  const [options, setOptions] = useState<ModelOption[]>(config.useMock ? fallback : []);
  const providerTypeKey = providerTypes.join(',');

  useEffect(() => {
    let active = true;
    loadModelCatalog().then((catalog) => {
      if (!active) return;
      const allowedTypes = new Set(providerTypeKey.split(','));
      const configured = catalog
        .filter((item) => allowedTypes.has(item.providerType))
        .map((item) => ({
          // 展示名去掉日期后缀，value 保留完整模型 ID
          name: formatModelLabel(item.model),
          value: item.model,
          // 画布只展示模型本身，不再显示提供商名称与平台
          description: '',
          params: item.params,
          modelParams: item.modelParams,
          providerId: item.providerId,
          platform: item.platform,
        }));
      setOptions(configured);
    }).catch(() => {
      setOptions([]);
    });
    return () => { active = false; };
  }, [providerTypeKey]);

  return options;
};

// 模型取值统一以“后端已启用的模型列表”为准：配置值若不在列表中就顺延到列表第一项，
// 避免历史画布里写死的占位模型名（例如 GVLM 3.1）被当成真实模型提交给后端。
const resolveModelValue = (configured: string | undefined, options: ModelOption[]) => {
  if (configured && options.some((option) => modelValueOf(option) === configured)) return configured;
  return options[0] ? modelValueOf(options[0]) : '';
};

const useSyncedModel = (
  configured: string | undefined,
  options: ModelOption[],
  onChange: (patch: Partial<WorkflowNodeData>) => void,
) => {
  const value = resolveModelValue(configured, options);
  useEffect(() => {
    if (value && configured !== value) onChange({ model: value });
  }, [configured, onChange, value]);
  return value;
};

interface ModelSelectorProps {
  ariaLabel: string;
  icon: ReactNode;
  value: string;
  options: ModelOption[];
  onChange: (value: string) => void;
}

const ModelSelector = ({ ariaLabel, icon, value, options, onChange }: ModelSelectorProps) => {
  const { open, setOpen, ref, menuStyle } = useEditorPopover();

  return (
    <div ref={ref} className={`workflow-model-control${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="workflow-model-trigger"
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((visible) => !visible)}
      >
        {icon}<span title={value}>{options.length
          ? (options.find(option => modelValueOf(option) === value)?.name || '请选择已配置模型')
          : '暂无可用模型'}</span><CanvasIcon name="DownOutlined" />
      </button>
      {open ? (
        <div className="workflow-model-menu" style={menuStyle} role="listbox" aria-label={ariaLabel}>
          {!options.length && <div className="workflow-model-empty">请先在后台启用对应类型的模型</div>}
          {options.map((option) => (
            <button
              type="button"
              key={modelValueOf(option)}
              role="option"
              title={modelValueOf(option)}
              aria-selected={modelValueOf(option) === value}
              className={modelValueOf(option) === value ? 'selected' : ''}
              onClick={() => { onChange(modelValueOf(option)); setOpen(false); }}
            >
              <span className="workflow-model-mark">{icon}</span>
              <span className="workflow-model-copy">
                <strong>{option.name}{option.latency ? <small>{option.latency}</small> : null}</strong>
                {option.description ? <em>{option.description}</em> : null}
              </span>
              {modelValueOf(option) === value ? <CanvasIcon name="CheckOutlined" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
};

interface ParameterGroup {
  label: string;
  value: string;
  options: Array<{ label: string; value: string }>;
  onChange: (value: string) => void;
}

const ParameterSelector = ({ ariaLabel, summary, groups, note, language = false }: { ariaLabel: string; summary: string; groups: ParameterGroup[]; note?: string; language?: boolean }) => {
  const { open, setOpen, ref, menuStyle } = useEditorPopover();

  return (
    <div ref={ref} className={`workflow-parameter-control${language ? ' is-language' : ''}${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="workflow-parameter-trigger"
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((visible) => !visible)}
      >
        <CanvasIcon name={language ? 'TranslationOutlined' : 'AspectRatio'} />
        {!language ? <><span>{summary}</span><CanvasIcon name="DownOutlined" /></> : null}
      </button>
      {open ? (
        <div className="workflow-parameter-menu" style={menuStyle} role="dialog" aria-label={ariaLabel}>
          {note ? <p className="workflow-parameter-note">{note}</p> : null}
          {groups.map((group) => (
            <section key={group.label}>
              <strong>{group.label}</strong>
              <div>
                {group.options.map((option) => (
                  <button
                    type="button"
                    key={option.value}
                    className={option.value === group.value ? 'selected' : ''}
                    aria-pressed={option.value === group.value}
                    onClick={() => group.onChange(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </section>
          ))}
          <button type="button" className="workflow-parameter-done" onClick={() => setOpen(false)}>完成</button>
        </div>
      ) : null}
    </div>
  );
};

const EditorExpandButton = ({ expanded, onClick }: { expanded: boolean; onClick: () => void }) => (
  <button
    type="button"
    className="workflow-editor-expand"
    aria-label={expanded ? '收起编辑器' : '展开编辑器'}
    title={expanded ? '收起' : '展开'}
    onClick={onClick}
  >
    {expanded ? <CanvasIcon name="ShrinkOutlined" /> : <CanvasIcon name="ExpandAltOutlined" />}
  </button>
);

const videoModels: ModelOption[] = [
  { name: '高质量图生视频模型', latency: '90s', description: '画面稳定、主体一致的图生视频' },
  { name: '通用品类视频模型', latency: '70s', description: '适合批量生成电商品类镜头' },
  { name: '产品运镜模型', latency: '85s', description: '突出商品细节与广告镜头运动' },
  { name: '高速视频模型', latency: '45s', description: '快速预览动作与镜头节奏' },
];

const imageModels: ModelOption[] = [
  { name: 'Lib Image', latency: '25s', description: '商品主体稳定，适合电商场景图' },
  { name: '高质感商品摄影', latency: '35s', description: '强化材质、光线与商业摄影质感' },
  { name: '人物场景一致性', latency: '45s', description: '适合模特、产品与场景联合生成' },
  { name: '快速预览模型', latency: '12s', description: '快速验证构图、比例与创意方向' },
];

const textModels = [
  { name: 'GVLM 3.1', latency: '20s', description: '多模态文本模型 Pro' },
  { name: 'CVLM 5.5', latency: '10s', description: '超智能大语言模型' },
  { name: 'GVLM 3.1 Flash', latency: '15s', description: '多模态文本模型 Lite' },
  { name: 'Qwen 3 VL Flash', latency: '10s', description: '视觉语言快速模型' },
];

const musicModels: ModelOption[] = [
  { name: '商业音乐生成模型', description: '适合广告节奏与品牌氛围' },
];

const voiceModels: ModelOption[] = [
  { name: '自然口播配音模型', description: '自然中文口播与旁白' },
  { name: '情绪广告配音模型', description: '强调节奏和卖点情绪' },
];

const TextModelSelector = ({ value, options, onChange }: { value: string; options: ModelOption[]; onChange: (value: string) => void }) => {
  const { open, setOpen, ref, menuStyle } = useEditorPopover();

  return (
    <div ref={ref} className={`workflow-text-model-control${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="workflow-text-model-trigger"
        aria-label="文本模型"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((visible) => !visible)}
      >
        <CanvasIcon name="OpenAIOutlined" />
        <span title={value}>{options.find(model => modelValueOf(model) === value)?.name || value || '暂无可用模型'}</span>
        <CanvasIcon name="DownOutlined" />
      </button>
      {open ? (
        <div className="workflow-text-model-menu" style={menuStyle} role="listbox" aria-label="文本模型">
          {!options.length && <div className="workflow-model-empty">请先在后台启用文本模型</div>}
          {options.map((model) => (
            <button
              type="button"
              key={modelValueOf(model)}
              role="option"
              title={modelValueOf(model)}
              aria-selected={modelValueOf(model) === value}
              className={modelValueOf(model) === value ? 'selected' : ''}
              onClick={() => { onChange(modelValueOf(model)); setOpen(false); }}
            >
              <span className="workflow-text-model-mark"><CanvasIcon name="OpenAIOutlined" /></span>
              <span className="workflow-text-model-copy">
                <strong>{model.name}<small>{model.latency}</small></strong>
                {model.description ? <em>{model.description}</em> : null}
              </span>
              {modelValueOf(model) === value ? <CanvasIcon name="CheckOutlined" /> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
};



/** 脚本节点主体：三步进度 + 打开工作台 */
const ScriptNodeBody = ({ data, nodeId, selected }: { data: WorkflowNodeData; nodeId: string; selected: boolean }) => {
  const [open, setOpen] = useState(false);
  const steps = (data.scriptSteps && typeof data.scriptSteps === 'object' ? data.scriptSteps : {}) as Record<string, boolean>;
  const assetPickCount = data.assetPicks && typeof data.assetPicks === 'object'
    ? Object.values(data.assetPicks).reduce((total, value) => total + (Array.isArray(value) ? value.length : 0), 0)
    : 0;
  const promptCount = data.shotPrompts && typeof data.shotPrompts === 'object'
    ? Object.keys(data.shotPrompts).length
    : 0;
  const shotCount = Array.isArray(data.scriptShots)
    ? data.scriptShots.length
    : Number(data.scriptCount || 0);
  const effectiveSteps = {
    shots: Boolean(steps.shots || shotCount > 0),
    assets: Boolean(steps.assets || assetPickCount > 0),
    prompts: Boolean(steps.prompts || (shotCount > 0 && promptCount >= shotCount)),
  };
  const items = [
    { key: 'shots', label: '确认镜头' },
    { key: 'assets', label: '准备资产' },
    { key: 'prompts', label: '合成提示词' },
  ];
  return (
    <div className="workflow-script-node nodrag nowheel">
      <div className="workflow-script-steps">
        <div className="workflow-script-icon-row">
          {items.map((item, index) => (
            <Fragment key={item.key}>
              <i className={effectiveSteps[item.key as keyof typeof effectiveSteps] ? 'is-done' : ''}>
                {effectiveSteps[item.key as keyof typeof effectiveSteps] ? <CanvasIcon name="CheckOutlined" /> : index + 1}
              </i>
              {index < items.length - 1 ? <em /> : null}
            </Fragment>
          ))}
        </div>
        <div className="workflow-script-label-row">
          {items.map((item) => (
            <span key={item.key} className={effectiveSteps[item.key as keyof typeof effectiveSteps] ? 'is-done' : ''}>{item.label}</span>
          ))}
        </div>
      </div>
      <div className="workflow-script-summary">
        <strong>{String(data.scriptName || '未选择脚本')}</strong>
        {data.scriptCount ? <small>{String(data.scriptCount)} 个镜头</small> : null}
      </div>
      <button type="button" className="workflow-script-open" onClick={() => setOpen(true)}>
        打开脚本节点 <CanvasIcon name="ArrowRightOutlined" />
      </button>
      <NodeToolbar isVisible={selected} position={Position.Top} offset={8} className="workflow-script-toolbar">
        <button type="button" onClick={() => setOpen(true)}><CanvasIcon name="RedoOutlined" />重新生成</button>
        <button type="button" disabled={!shotCount} onClick={() => { useWorkflowStore.getState().createShotBatch(nodeId, 'storyboard'); }}>
          <CanvasIcon name="ApartmentOutlined" />批量生成分镜{shotCount ? ` · ${shotCount}` : ''}
        </button>
        <button type="button" disabled={!shotCount} onClick={() => { useWorkflowStore.getState().createShotBatch(nodeId, 'video'); }}>
          <CanvasIcon name="VideoCameraOutlined" />批量生视频{shotCount ? ` · ${shotCount}` : ''}
        </button>
      </NodeToolbar>
      {open ? (
        <ScriptWorkbench
          nodeId={nodeId}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  );
};

const TextEditorBody = ({ data, isBusy, onChange, onRun, onStartCanvasSelection }: EditorBodyProps) => {
  const [expanded, setExpanded] = useState(false);
  const [referencesOpen, setReferencesOpen] = useState(false);
  const modelOptions = useProviderModelOptions(['llm'], textModels);
  const modelValue = useSyncedModel(data.model, modelOptions, onChange);

  return (
    <div className={`workflow-native-editor workflow-text-editor nodrag nowheel${expanded ? ' is-expanded' : ''}`}>
      <button
        type="button"
        className="workflow-text-expand"
        aria-label={expanded ? '收起文本编辑器' : '展开文本编辑器'}
        title={expanded ? '收起' : '展开'}
        onClick={() => setExpanded((value) => !value)}
      >
        {expanded ? <CanvasIcon name="ShrinkOutlined" /> : <CanvasIcon name="ExpandAltOutlined" />}
      </button>
      {referencesOpen || data.referenceLabels?.length || data.referenceMarks?.length || data.assetUrl ? <ReferenceStrip data={data} onChange={onChange} onStartCanvasSelection={onStartCanvasSelection} /> : null}
      <textarea
        aria-label="文本内容"
        value={data.prompt || ''}
        placeholder="写下你想讲的故事、场景或角色设定。例如：一个来自未来的机器人，在城市屋顶看星星。"
        onChange={(event) => onChange({ prompt: event.target.value })}
      />
      <footer className="workflow-native-toolbar">
        <TextModelSelector value={modelValue} options={modelOptions} onChange={(model) => onChange({ model })} />
        <span className="workflow-toolbar-spacer" />
        <div className="workflow-text-toolbar-actions">
          <button type="button" className="workflow-toolbar-icon" title="参考和标记" aria-label="参考和标记" aria-pressed={referencesOpen} onClick={() => setReferencesOpen(value => !value)}><CanvasIcon name="PlusOutlined" /></button>
          <ParameterSelector language ariaLabel="文本输出语言" summary="语言" groups={[{ label: '输出语言', value: data.language || '中文', options: ['中文', 'English', '自动'].map(value => ({ value, label: value })), onChange: language => onChange({ language }) }]} />
          <span className="workflow-text-credit" title="预计消耗 6 点">
            <CanvasIcon name="ThunderboltOutlined" /> 6
          </span>
          <button
            type="button"
            className="workflow-text-run"
            title="生成文本"
            aria-label="生成文本"
            disabled={isBusy || !(data.prompt || '').trim()}
            onClick={onRun}
          >
            {isBusy ? <CanvasIcon name="LoadingOutlined" spin /> : <CanvasIcon name="ArrowUpOutlined" />}
          </button>
        </div>
      </footer>
    </div>
  );
};

const ImageEditorBody = ({ nodeId, data, isBusy, onChange, onRun, onStartCanvasSelection }: EditorBodyProps) => {
  const [expanded, setExpanded] = useState(false);
  const modelOptions = useProviderModelOptions(['image', 'vision'], imageModels);
  const modelValue = useSyncedModel(data.model, modelOptions, onChange);
  const aspectRatio = data.aspectRatio || '16:9';
  const quality = data.quality || '高画质';
  const resolution = data.resolution || '4K';
  const batchSize = String(data.batchSize || 1);
  // 参数选项以当前模型在后台声明的为准，未声明时回落到画布默认
  const activeModel = modelOptions.find((option) => modelValueOf(option) === modelValue);
  const aspectOptions = ensureCurrent(paramOptions(activeModel, 'aspectRatio', ['1:1', '1:2', '2:1', '9:16', '16:9', '3:4', '4:3', '3:2', '2:3', '5:4', '4:5', '21:9', '9:21']), aspectRatio);
  const qualityOptions = ensureCurrent(paramOptions(activeModel, 'quality', ['低画质', '标准画质', '高画质']), quality);
  const resolutionOptions = ensureCurrent(paramOptions(activeModel, 'resolution', ['1K', '2K', '4K']), resolution);
  const batchOptions = ensureCurrent(paramOptions(activeModel, 'batchSize', ['1', '2', '4', '8']), batchSize);
  const formatOptions = paramOptions(activeModel, 'format', []);
  const format = String(data.format || formatOptions[0] || 'png');
  const fixedParamsNote = canvasParamNote(activeModel);
  const parameterGroups: ParameterGroup[] = [
    { label: '画面比例', value: aspectRatio, options: aspectOptions.map((value) => ({ value, label: value })), onChange: (value) => onChange({ aspectRatio: value }) },
    { label: '画面质量', value: quality, options: qualityOptions.map((value) => ({ value, label: value })), onChange: (value) => onChange({ quality: value }) },
    { label: '分辨率', value: resolution, options: resolutionOptions.map((value) => ({ value, label: value })), onChange: (value) => onChange({ resolution: value }) },
    { label: '生成数量', value: batchSize, options: batchOptions.map((value) => ({ value, label: `${value} 张` })), onChange: (value) => onChange({ batchSize: numberValue(value, 1) }) },
  ];
  if (formatOptions.length) {
    parameterGroups.push({ label: '输出格式', value: format, options: formatOptions.map((value) => ({ value, label: value.toUpperCase() })), onChange: (value) => onChange({ format: value }) });
  }
  // 后台给这个模型配了画布参数时，完全以配置为准，不再追加内置默认项
  const modelParamGroups = canvasParamGroups(activeModel, data, onChange);
  const usesModelParams = (activeModel?.modelParams || []).length > 0;
  const effectiveGroups = usesModelParams ? modelParamGroups : parameterGroups;
  const parameterSummary = usesModelParams
    ? modelParamGroups.map((group) => group.value).join(' · ') || '模型参数'
    : `${aspectRatio} · ${quality} · ${resolution} · ${batchSize}张${formatOptions.length ? ` · ${format.toUpperCase()}` : ''}`;

  return (
    <div className={`workflow-native-editor workflow-image-editor nodrag nowheel${expanded ? ' is-expanded' : ''}`}>
      <EditorExpandButton expanded={expanded} onClick={() => setExpanded((value) => !value)} />
      <ReferenceStrip nodeId={nodeId} data={data} onChange={onChange} onStartCanvasSelection={onStartCanvasSelection} />
      <textarea
        aria-label="图片生成指令"
        value={data.prompt || ''}
        placeholder="描述产品、场景、构图、材质和光线，也可以引用画布中的商品或人物…"
        onChange={(event) => onChange({ prompt: event.target.value })}
      />
      <footer className="workflow-native-toolbar">
        <ModelSelector
          ariaLabel="图片模型"
          icon={<CanvasIcon name="FileImageOutlined" />}
          value={modelValue}
          options={modelOptions}
          onChange={(model) => onChange({ model })}
        />
        <i />
        <ParameterSelector
          ariaLabel="图片参数"
          summary={parameterSummary}
          note={fixedParamsNote}
          groups={effectiveGroups}
        />
        <button type="button" className={`workflow-toolbar-icon${data.autoLink !== false ? ' has-indicator' : ''}`} title="自动引用上游节点" aria-label="自动引用上游节点" aria-pressed={data.autoLink !== false} onClick={() => onChange({ autoLink: data.autoLink === false })}><CanvasIcon name="AppstoreOutlined" /></button>
        <button type="button" className="workflow-toolbar-icon" title="选择画布参考" aria-label="选择画布参考" onClick={() => onStartCanvasSelection('reference')}><CanvasIcon name="CameraOutlined" /></button>
        <span className="workflow-toolbar-spacer" />
        <ParameterSelector language ariaLabel="图片提示词语言" summary="语言" groups={[{ label: '提示词语言', value: data.language || '中文', options: ['中文', 'English'].map(value => ({ value, label: value })), onChange: language => onChange({ language }) }]} />
        <NodeAdvancedSettings data={data} onChange={onChange} />
        <span className="workflow-editor-credit"><CanvasIcon name="ThunderboltOutlined" /> {Math.max(1, Number(batchSize)) * 30}</span>
        <button type="button" className="workflow-editor-run" aria-label="生成图片" disabled={isBusy || !(data.prompt || '').trim()} onClick={onRun}>
          {isBusy ? <CanvasIcon name="LoadingOutlined" spin /> : <CanvasIcon name="ArrowUpOutlined" />}
        </button>
      </footer>
    </div>
  );
};

const VideoEditorBody = ({ nodeId, data, isBusy, onChange, onRun, onStartCanvasSelection }: EditorBodyProps) => {
  const [expanded, setExpanded] = useState(false);
  const modelOptions = useProviderModelOptions(['video'], videoModels);
  const modelValue = useSyncedModel(data.model, modelOptions, onChange);
  const aspectRatio = data.aspectRatio || '9:16';
  const duration = String(data.durationSeconds || 8);
  const resolution = data.resolution || '720p';
  const generateAudio = data.generateAudio !== false;
  const format = data.format || 'mp4';
  const watermark = data.watermark === true;
  const omniReferenceTaskType = data.omniReferenceTaskType || 'auto';
  const serviceTier = data.serviceTier || 'default';
  const returnLastFrame = data.returnLastFrame === true;
  const draft = data.draft === true;
  const activeModel = modelOptions.find((option) => modelValueOf(option) === modelValue);
  const aspectOptions = ensureCurrent(paramOptions(activeModel, 'aspectRatio', ['9:16', '16:9', '1:1', '4:3', '3:4', '21:9', 'adaptive']), aspectRatio);
  const durationOptions = ensureCurrent(paramOptions(activeModel, 'durationSeconds', ['4', '5', '8', '10', '15', '30', '-1']), duration);
  const resolutionOptions = ensureCurrent(paramOptions(activeModel, 'resolution', ['480p', '720p', '1080p']), resolution);
  const formatOptions = ensureCurrent(paramOptions(activeModel, 'format', ['mp4', 'mov']), format);
  const fixedParamsNote = canvasParamNote(activeModel);
  const parameterGroups: ParameterGroup[] = [
    { label: '画面比例', value: aspectRatio, options: aspectOptions.map((value) => ({ value, label: value })), onChange: (value) => onChange({ aspectRatio: value }) },
    { label: '单镜头时长', value: duration, options: durationOptions.map((value) => ({ value, label: `${value} 秒` })), onChange: (value) => onChange({ durationSeconds: numberValue(value, 8) }) },
    { label: '分辨率', value: resolution, options: resolutionOptions.map((value) => ({ value, label: value.toUpperCase() })), onChange: (value) => onChange({ resolution: value }) },
    { label: '生成有声视频', value: String(generateAudio), options: [{ value: 'true', label: '开启' }, { value: 'false', label: '关闭' }], onChange: (value) => onChange({ generateAudio: value === 'true' }) },
    { label: '输出格式', value: format, options: formatOptions.map((value) => ({ value, label: value.toUpperCase() })), onChange: (value) => onChange({ format: value }) },
    { label: '视频水印', value: String(watermark), options: [{ value: 'false', label: '关闭' }, { value: 'true', label: '开启' }], onChange: (value) => onChange({ watermark: value === 'true' }) },
    { label: '参考任务类型', value: omniReferenceTaskType, options: ['auto', 'reference', 'edit', 'extend'].map((value) => ({ value, label: value })), onChange: (value) => onChange({ omniReferenceTaskType: value as WorkflowNodeData['omniReferenceTaskType'] }) },
    { label: '服务等级', value: serviceTier, options: ['default', 'flex'].map((value) => ({ value, label: value })), onChange: (value) => onChange({ serviceTier: value }) },
    { label: '返回尾帧', value: String(returnLastFrame), options: [{ value: 'false', label: '关闭' }, { value: 'true', label: '开启' }], onChange: (value) => onChange({ returnLastFrame: value === 'true' }) },
    { label: '草稿模式', value: String(draft), options: [{ value: 'false', label: '关闭' }, { value: 'true', label: '开启' }], onChange: (value) => onChange({ draft: value === 'true' }) },
  ];
  const modelParamGroups = canvasParamGroups(activeModel, data, onChange);
  // 和图片节点保持一致：后台声明了 model_params 时完全由后台控制可见字段和候选值。
  const usesModelParams = (activeModel?.modelParams || []).length > 0;
  const effectiveGroups = usesModelParams ? modelParamGroups : parameterGroups;
  const parameterSummary = effectiveGroups.slice(0, 5).map((group) => group.value).join(' · ') || '视频参数';
  const hasPromptSource = Boolean(
    (data.prompt || '').trim()
    || data.referenceNodeIds?.length
    || data.uploadedReferences?.length
    || data.assetUrl,
  );

  return (
    <div className={`workflow-native-editor workflow-video-editor nodrag nowheel${expanded ? ' is-expanded' : ''}`}>
      <EditorExpandButton expanded={expanded} onClick={() => setExpanded((value) => !value)} />
      <ReferenceStrip nodeId={nodeId} data={data} video onChange={onChange} onStartCanvasSelection={onStartCanvasSelection} />
      <textarea
        aria-label="视频生成指令"
        value={data.prompt || ''}
        placeholder="描述主体动作、镜头运动、节奏和光线…"
        onChange={(event) => onChange({ prompt: event.target.value })}
      />
      <footer className="workflow-native-toolbar">
        <ModelSelector
          ariaLabel="视频模型"
          icon={<CanvasIcon name="VideoCameraOutlined" />}
          value={modelValue}
          options={modelOptions}
          onChange={(model) => onChange({ model })}
        />
        <i />
        <VideoParameterSelector
          ariaLabel="视频参数"
          summary={parameterSummary}
          note={fixedParamsNote}
          groups={effectiveGroups}
        />
        <button type="button" className={`workflow-toolbar-icon${data.autoLink !== false ? ' has-indicator' : ''}`} title="自动引用上游节点" aria-label="自动引用上游节点" aria-pressed={data.autoLink !== false} onClick={() => onChange({ autoLink: data.autoLink === false })}><CanvasIcon name="AppstoreOutlined" /></button>
        <button type="button" className="workflow-toolbar-icon" title="选择画布参考" aria-label="选择画布参考" onClick={() => onStartCanvasSelection('reference')}><CanvasIcon name="CameraOutlined" /></button>
        <span className="workflow-toolbar-spacer" />
        <ParameterSelector language ariaLabel="视频提示词语言" summary="语言" groups={[{ label: '提示词语言', value: data.language || '中文', options: ['中文', 'English'].map(value => ({ value, label: value })), onChange: language => onChange({ language }) }]} />
        <NodeAdvancedSettings data={data} onChange={onChange} />
        <span className="workflow-editor-credit"><CanvasIcon name="ThunderboltOutlined" /> 30</span>
        <button type="button" className="workflow-editor-run" aria-label="生成视频" disabled={isBusy || !hasPromptSource} onClick={onRun}>
          {isBusy ? <CanvasIcon name="LoadingOutlined" spin /> : <CanvasIcon name="ArrowUpOutlined" />}
        </button>
      </footer>
    </div>
  );
};

const AudioEditorBody = ({ nodeId, data, isBusy, onChange, onRun, onStartCanvasSelection }: EditorBodyProps) => {
  const [expanded, setExpanded] = useState(false);
  const [characterOptions, setCharacterOptions] = useState<CharacterPickerOption[]>([]);
  const [voiceProviders, setVoiceProviders] = useState<VoiceProviderCatalog[]>([]);
  const [rolePickerOpen, setRolePickerOpen] = useState(false);
  const [voicePickerOpen, setVoicePickerOpen] = useState(false);
  const [voicePreviewBusy, setVoicePreviewBusy] = useState(false);
  const [voicePreviewPlaying, setVoicePreviewPlaying] = useState(false);
  const [voicePreviewError, setVoicePreviewError] = useState('');
  const voicePreviewAudioRef = useRef<HTMLAudioElement | null>(null);
  const voicePreviewCacheRef = useRef<Record<string, string>>({});
  const audioMode = data.kind === 'audio'
    ? data.audioMode || 'voice'
    : data.kind === 'music' ? 'music' : 'voice';
  const isVoiceMode = audioMode === 'voice';
  const isMusicMode = audioMode === 'music';
  useEffect(() => {
    if (!isVoiceMode) return;
    let alive = true;
    Promise.all([
      api.get('/creative-resources', { params: { type: 'character', page: 1, pageSize: 50 } }),
      ttsApi.voices(),
    ]).then(([characterResult, catalogs]) => {
      if (!alive) return;
      const list = (characterResult as unknown as {
        list?: Array<{
          id: string;
          name: string;
          coverUrl?: string;
          category?: string;
          description?: string;
          config?: { voice?: string; voiceProfile?: WorkflowNodeData['voiceProfile'] };
        }>;
      }).list || [];
      setCharacterOptions(list.map((item) => ({
        id: String(item.id),
        name: item.name,
        coverUrl: item.coverUrl,
        category: item.category,
        description: item.description,
        voice: item.config?.voice,
        voiceProfile: item.config?.voiceProfile,
      })));
      setVoiceProviders(catalogs || []);
    }).catch(() => undefined);
    return () => { alive = false; };
  }, [isVoiceMode]);
  const modelOptions = useProviderModelOptions(
    isMusicMode ? ['music'] : ['tts'],
    isMusicMode ? musicModels : voiceModels,
  );
  const modelValue = useSyncedModel(data.model, modelOptions, onChange);
  const activeModel = modelOptions.find((option) => modelValueOf(option) === modelValue);
  const currentCharacter = characterOptions.find((item) => item.id === String(data.characterResourceId || ''));
  const availableProviderVoices = voiceProviders.filter((provider) => (
    !activeModel?.providerId || provider.providerId === activeModel.providerId
  ));
  const selectedVoiceProfile = data.voiceProfile
    || currentCharacter?.voiceProfile
    || (currentCharacter?.voice ? {
      providerId: '',
      provider: 'Edge TTS',
      resourceId: '',
      speakerId: currentCharacter.voice,
      displayName: currentCharacter.voice,
      status: 'ready' as const,
      origin: 'preset' as const,
    } : undefined);
  const selectedVoiceProvider = voiceProviders.find((provider) => provider.providerId === selectedVoiceProfile?.providerId);
  const selectedVoiceOption = selectedVoiceProvider?.voices.find((voice) => voice.speakerId === selectedVoiceProfile?.speakerId);
  const selectedVoiceKey = selectedVoiceProfile
    ? `${selectedVoiceProfile.providerId}:${selectedVoiceProfile.speakerId}`
    : '';
  const selectedVoiceMeta = selectedVoiceOption?.meta
    || (selectedVoiceProfile?.origin === 'clone' ? '复刻音色' : selectedVoiceProfile?.origin === 'design' ? '设计音色' : '预设音色');
  const sampleRateOptions = ensureCurrent(
    paramOptions(activeModel, 'sampleRate', ['24k', '44.1k', '48k']),
    String(data.audioSampleRate || '24k'),
  );
  const audioFormatOptions = ensureCurrent(
    paramOptions(activeModel, 'format', ['wav', 'mp3']),
    String(data.audioFormat || 'wav'),
  );
  const musicStyleOptions = ensureCurrent(
    paramOptions(activeModel, 'musicStyle', ['轻快广告', '电影氛围', '电子节奏', '舒缓钢琴']),
    String(data.musicStyle || '轻快广告'),
  );
  const hasVoice = Boolean(data.voiceProfile || data.voice || currentCharacter?.voiceProfile || currentCharacter?.voice);
  const canRun = Boolean((data.prompt || '').trim() && (isMusicMode || hasVoice));
  const parameterGroups: ParameterGroup[] = isMusicMode
    ? [
        { label: '音乐时长', value: String(data.durationSeconds || 30), options: ['15', '30', '60'].map(value => ({ value, label: `${value} 秒` })), onChange: value => onChange({ durationSeconds: numberValue(value, 30) }) },
        { label: '音乐风格', value: String(data.musicStyle || '轻快广告'), options: musicStyleOptions.map(value => ({ value, label: value })), onChange: musicStyle => onChange({ musicStyle }) },
      ]
    : [
        { label: '语言', value: data.language || '中文', options: ['中文', 'English'].map(value => ({ value, label: value })), onChange: language => onChange({ language }) },
        { label: '采样率', value: String(data.audioSampleRate || '24k'), options: sampleRateOptions.map(value => ({ value, label: value })), onChange: audioSampleRate => onChange({ audioSampleRate }) },
        { label: '输出格式', value: String(data.audioFormat || 'wav'), options: audioFormatOptions.map(value => ({ value, label: value })), onChange: audioFormat => onChange({ audioFormat }) },
      ];

  useEffect(() => {
    voicePreviewAudioRef.current?.pause();
    voicePreviewAudioRef.current = null;
    setVoicePreviewPlaying(false);
    setVoicePreviewBusy(false);
    setVoicePreviewError('');
  }, [selectedVoiceKey]);

  useEffect(() => () => {
    voicePreviewAudioRef.current?.pause();
  }, []);

  const previewSelectedVoice = async () => {
    if (!selectedVoiceProfile || voicePreviewBusy) return;
    if (voicePreviewAudioRef.current && !voicePreviewAudioRef.current.paused) {
      voicePreviewAudioRef.current.pause();
      return;
    }
    setVoicePreviewBusy(true);
    setVoicePreviewError('');
    try {
      let url = voicePreviewCacheRef.current[selectedVoiceKey];
      if (!url) {
        const sample = (data.prompt || '').trim().slice(0, 48) || '你好，这是当前音色的试听效果。';
        if (currentCharacter?.voiceProfile) {
          const result = await ttsApi.previewCharacterVoice(currentCharacter.id, sample);
          url = result.assetUrl;
        } else if (currentCharacter?.voice) {
          const result = await ttsApi.previewEdgeVoice(currentCharacter.voice, sample);
          url = result.url;
        } else {
          const result = await ttsApi.previewVoice(selectedVoiceProfile, sample);
          url = result.assetUrl;
        }
        if (!url) throw new Error('empty voice preview');
        voicePreviewCacheRef.current[selectedVoiceKey] = url;
      }
      const audio = new Audio(url);
      voicePreviewAudioRef.current?.pause();
      voicePreviewAudioRef.current = audio;
      audio.addEventListener('play', () => setVoicePreviewPlaying(true));
      audio.addEventListener('pause', () => setVoicePreviewPlaying(false));
      audio.addEventListener('ended', () => setVoicePreviewPlaying(false));
      await audio.play();
    } catch {
      setVoicePreviewPlaying(false);
      setVoicePreviewError('试听生成失败，请检查 TTS Provider');
    } finally {
      setVoicePreviewBusy(false);
    }
  };

  return <div className={`workflow-native-editor workflow-audio-editor nodrag nowheel${expanded ? ' is-expanded' : ''}`}>
    <EditorExpandButton expanded={expanded} onClick={() => setExpanded(value => !value)} />
    {data.kind === 'audio' ? <div className="workflow-audio-mode-row">
      <div className="workflow-audio-mode-switch" role="tablist" aria-label="音频生成模式">
        <button
          type="button"
          role="tab"
          aria-selected={isVoiceMode}
          className={isVoiceMode ? 'is-active' : ''}
          onClick={() => onChange({ audioMode: 'voice', title: '旁白配音', model: undefined })}
        >
          <CanvasIcon name="AudioOutlined" />旁白 / 配音
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={isMusicMode}
          className={isMusicMode ? 'is-active' : ''}
          onClick={() => onChange({ audioMode: 'music', title: '背景音乐', model: undefined })}
        >
          <CanvasIcon name="SoundOutlined" />背景音乐
        </button>
      </div>
    </div> : null}
    {isVoiceMode ? <div className="workflow-audio-resource-row">
      <div className="workflow-audio-resource-field is-role">
        <span>关联角色</span>
        <button
          type="button"
          className={`workflow-role-resource-trigger${currentCharacter ? ' has-resource' : ''}`}
          aria-label="选择关联角色"
          onClick={() => setRolePickerOpen(true)}
        >
          <span className="workflow-role-resource-thumb">
            {currentCharacter?.coverUrl
              ? <img src={currentCharacter.coverUrl} alt={currentCharacter.name} />
              : <CanvasIcon name="UserOutlined" />}
          </span>
          <span className="workflow-role-resource-copy">
            <strong>{currentCharacter?.name || '不选择角色'}</strong>
            <small>{currentCharacter
              ? currentCharacter.voiceProfile || currentCharacter.voice ? '角色音色可复用' : '角色暂无音色'
              : '使用独立音色'}</small>
          </span>
          <CanvasIcon name="DownOutlined" />
        </button>
      </div>
      <div className="workflow-audio-resource-field is-voice">
        <span>音色</span>
        <div className={`workflow-voice-resource${selectedVoiceProfile ? '' : ' is-missing'}`}>
          <button
            type="button"
            className="workflow-voice-resource-main"
            aria-label="选择配音音色"
            onClick={() => setVoicePickerOpen(true)}
          >
            <span className="workflow-voice-resource-thumb">
              {currentCharacter?.coverUrl
                ? <img src={currentCharacter.coverUrl} alt="" />
                : <span className="workflow-voice-thumb-wave" aria-hidden="true">
                    {Array.from({ length: 5 }, (_, index) => <i key={index} />)}
                  </span>}
              {voicePreviewPlaying ? <i /> : null}
            </span>
            <span className="workflow-voice-resource-copy">
              <strong>{selectedVoiceProfile?.displayName || (currentCharacter?.voice ? currentCharacter.voice : '选择音色')}</strong>
              <small className={voicePreviewError ? 'is-error' : ''}>{voicePreviewError || (selectedVoiceProfile
                ? `${selectedVoiceProfile.provider || selectedVoiceProvider?.providerName || 'TTS'} · ${selectedVoiceMeta}`
                : currentCharacter ? '该角色尚未配置音色' : `${availableProviderVoices.length} 个预设音色可选`)}</small>
            </span>
            <CanvasIcon name="DownOutlined" />
          </button>
          <button
            type="button"
            className={`workflow-voice-resource-preview${voicePreviewPlaying ? ' is-playing' : ''}`}
            aria-label={voicePreviewPlaying ? '暂停音色试听' : '试听当前音色'}
            disabled={!selectedVoiceProfile || voicePreviewBusy}
            onClick={() => { void previewSelectedVoice(); }}
          >
            {voicePreviewBusy
              ? <CanvasIcon name="LoadingOutlined" spin />
              : <CanvasIcon name={voicePreviewPlaying ? 'Pause' : 'PlayCircleFilled'} />}
          </button>
        </div>
      </div>
      <div className="workflow-audio-resource-field is-reference">
        <span>参考</span>
        <ReferenceStrip nodeId={nodeId} data={data} audio onChange={onChange} onStartCanvasSelection={onStartCanvasSelection} />
      </div>
    </div> : null}
    {rolePickerOpen ? <CharacterPickerDialog
      characters={characterOptions}
      selectedId={String(data.characterResourceId || '')}
      onClose={() => setRolePickerOpen(false)}
      onConfirm={(character) => onChange({
        characterResourceId: character?.id || '',
        voice: character ? undefined : '',
        voiceProfile: character ? undefined : undefined,
      })}
    /> : null}
    {voicePickerOpen ? <VoicePickerDialog
      catalogs={availableProviderVoices}
      selectedProfile={selectedVoiceProfile}
      sampleText={data.prompt}
      onClose={() => setVoicePickerOpen(false)}
      onConfirm={(voiceProfile) => onChange({
        characterResourceId: '',
        voice: voiceProfile.speakerId,
        voiceProfile,
      })}
    /> : null}
    <textarea
      aria-label="音频生成指令"
      value={data.prompt || ''}
      maxLength={2000}
      placeholder={isMusicMode ? '描述音乐风格、节奏、情绪和乐器…' : '输入旁白文案，或连接上游脚本文本…'}
      onChange={(event) => onChange({ prompt: event.target.value })}
    />
    <footer className="workflow-native-toolbar">
      <ModelSelector ariaLabel="音频模型" icon={<CanvasIcon name="SoundOutlined" />} value={modelValue} options={modelOptions} onChange={model => onChange({ model })} />
      <i />
      <ParameterSelector
        ariaLabel="音频参数"
        summary={isMusicMode
          ? `${data.durationSeconds || 30}秒 · ${data.musicStyle || '轻快广告'}`
          : `${data.language || '中文'} · ${data.audioSampleRate || '24k'} · ${data.audioFormat || 'wav'}`}
        groups={parameterGroups}
      />
      <span className="workflow-toolbar-spacer" />
      <NodeAdvancedSettings data={data} onChange={onChange} />
      <span className="workflow-character-count">{(data.prompt || '').length}/2000</span>
      <span className="workflow-editor-credit" title="演示估算"><CanvasIcon name="ThunderboltOutlined" />1</span>
      <button type="button" className="workflow-editor-run" aria-label={isMusicMode ? '生成音乐' : '生成配音'} disabled={isBusy || !canRun} onClick={onRun}>{isBusy ? <CanvasIcon name="LoadingOutlined" spin /> : <CanvasIcon name="ArrowUpOutlined" />}</button>
    </footer>
  </div>;
};

const formatMediaTime = (value: number) => {
  if (!Number.isFinite(value) || value < 0) return '0:00';
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60);
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
};

const resolveMediaPreviewUrl = (url: string) => {
  if (/^https?:\/\/(?:localhost|127\.0\.0\.1):8080\/uploads\//i.test(url)) {
    return new URL(url).pathname + new URL(url).search;
  }
  if (url.startsWith('/uploads/')) return url;
  return url;
};

const stopNodeInteraction = (event: React.SyntheticEvent) => {
  event.stopPropagation();
};

const AudioNodePreview = ({ url, title, music }: { url: string; title: string; music: boolean }) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setDuration(0);
    setCurrentTime(0);
    setPlaying(false);
    setError('');
  }, [url]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return undefined;
    const syncDuration = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
    };
    syncDuration();
    const frame = window.requestAnimationFrame(syncDuration);
    audio.addEventListener('loadedmetadata', syncDuration);
    audio.addEventListener('durationchange', syncDuration);
    audio.addEventListener('canplay', syncDuration);
    return () => {
      window.cancelAnimationFrame(frame);
      audio.removeEventListener('loadedmetadata', syncDuration);
      audio.removeEventListener('durationchange', syncDuration);
      audio.removeEventListener('canplay', syncDuration);
    };
  }, [url]);

  const togglePlayback = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    try {
      if (audio.paused) {
        if (audio.ended || audio.currentTime >= audio.duration - 0.08) {
          audio.currentTime = 0;
          setCurrentTime(0);
        }
        await audio.play();
      }
      else audio.pause();
    } catch {
      setError('音频暂时无法播放');
    }
  };

  const seek = (value: string) => {
    const next = Number(value);
    if (!Number.isFinite(next) || !audioRef.current) return;
    audioRef.current.currentTime = next;
    setCurrentTime(next);
  };

  return (
    <div
      className={`workflow-compact-audio-preview nodrag nopan nowheel${playing ? ' is-playing' : ''}`}
      aria-label={`${title}试听`}
      onClick={stopNodeInteraction}
      onPointerDown={stopNodeInteraction}
    >
      <audio
        ref={audioRef}
        src={url}
        preload="auto"
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
        onDurationChange={(event) => setDuration(event.currentTarget.duration)}
        onLoadedData={(event) => setDuration(event.currentTarget.duration)}
        onCanPlay={(event) => setDuration(event.currentTarget.duration)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setCurrentTime(0);
          setPlaying(false);
        }}
        onError={() => setError('音频暂时无法播放')}
      />
      <div className="workflow-audio-preview-topline">
        <span className={`workflow-audio-preview-icon${music ? ' is-music' : ''}`}>
          <CanvasIcon name={music ? 'SoundOutlined' : 'AudioOutlined'} />
        </span>
        <span className="workflow-audio-preview-copy">
          <strong>{music ? '背景音乐' : '旁白配音'}</strong>
          <small>{music ? 'MUSIC TRACK' : 'VOICE TRACK'}</small>
        </span>
        <span className="workflow-audio-preview-duration">{formatMediaTime(duration)}</span>
      </div>
      <div className="workflow-audio-preview-controls">
        <button
          type="button"
          onClick={(event) => {
            stopNodeInteraction(event);
            void togglePlayback();
          }}
          aria-label={playing ? '暂停音频' : '播放音频'}
        >
          <CanvasIcon name={playing ? 'Pause' : 'PlayCircleFilled'} />
        </button>
        <div className="workflow-audio-preview-track">
          <div className="workflow-audio-preview-wave" aria-hidden="true">
            {Array.from({ length: 18 }, (_, index) => <i key={index} />)}
          </div>
          <progress
            aria-hidden="true"
            value={Math.min(currentTime, duration || 0)}
            max={Math.max(duration, 0.01)}
          />
          <input
            aria-label="音频播放进度"
            type="range"
            min={0}
            max={Math.max(duration, 0.01)}
            step={0.01}
            value={Math.min(currentTime, duration || 0)}
            onClick={stopNodeInteraction}
            onPointerDown={stopNodeInteraction}
            onChange={(event) => seek(event.target.value)}
          />
          <span>{formatMediaTime(currentTime)} / {formatMediaTime(duration)}</span>
        </div>
      </div>
      <span className="workflow-audio-preview-state">{error || (duration ? 'READY' : 'LOADING')}</span>
    </div>
  );
};

const VideoNodePreview = ({ url, title, poster }: { url: string; title: string; poster?: string }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [duration, setDuration] = useState(0);
  const [currentTime, setCurrentTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setDuration(0);
    setCurrentTime(0);
    setPlaying(false);
    setError('');
  }, [url]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return undefined;
    const syncDuration = () => {
      if (Number.isFinite(video.duration) && video.duration > 0) setDuration(video.duration);
    };
    syncDuration();
    const frame = window.requestAnimationFrame(syncDuration);
    video.addEventListener('loadedmetadata', syncDuration);
    video.addEventListener('durationchange', syncDuration);
    video.addEventListener('canplay', syncDuration);
    return () => {
      window.cancelAnimationFrame(frame);
      video.removeEventListener('loadedmetadata', syncDuration);
      video.removeEventListener('durationchange', syncDuration);
      video.removeEventListener('canplay', syncDuration);
    };
  }, [url]);

  const togglePlayback = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      if (video.paused) {
        if (video.ended || video.currentTime >= video.duration - 0.08) {
          video.currentTime = 0;
          setCurrentTime(0);
        }
        await video.play();
      }
      else video.pause();
    } catch {
      setError('视频暂时无法播放');
    }
  };

  return (
    <div className={`workflow-video-preview nowheel${playing ? ' is-playing' : ''}`}>
      <video
        className="nodrag nopan"
        ref={videoRef}
        src={url}
        poster={poster}
        controls
        playsInline
        preload="auto"
        aria-label={`${title}预览`}
        onLoadedMetadata={(event) => {
          const nextDuration = event.currentTarget.duration;
          setDuration(nextDuration);
          if (Number.isFinite(nextDuration) && nextDuration > 0) {
            const firstFrame = Math.min(0.08, nextDuration / 10);
            event.currentTarget.currentTime = firstFrame;
            setCurrentTime(firstFrame);
          }
        }}
        onDurationChange={(event) => setDuration(event.currentTarget.duration)}
        onLoadedData={(event) => setDuration(event.currentTarget.duration)}
        onCanPlay={(event) => setDuration(event.currentTarget.duration)}
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
        onError={() => setError('视频暂时无法播放')}
      />
      {!playing ? <button type="button" className="workflow-video-play-overlay" aria-label="播放视频" onClick={(event) => {
        stopNodeInteraction(event);
        void togglePlayback();
      }}>
        <CanvasIcon name="PlayCircleFilled" />
      </button> : null}
      <span className="workflow-video-duration">
        {error || `${formatMediaTime(currentTime)} / ${formatMediaTime(duration)}`}
      </span>
    </div>
  );
};

const CompactNodePreview = ({ data }: { data: WorkflowNodeData }) => {
  const previewUrl = data.outputUrl || data.assetUrl;
  const playablePreviewUrl = previewUrl ? resolveMediaPreviewUrl(previewUrl) : '';
  if (data.assetUrl && visualResourceKinds.has(data.kind)) {
    return (
      <div className="workflow-compact-media is-resource-image">
        <img src={data.assetUrl} alt={data.title} />
      </div>
    );
  }

  if (mediaKinds.has(data.kind) || data.kind === 'editor' || data.kind === 'export') {
    const isVideo = data.kind === 'video'
      || data.kind === 'batchMaterial'
      || data.kind === 'editor'
      || data.kind === 'export'
      || /\.(mp4|mov|webm)(?:[?#]|$)/i.test(previewUrl || '');
    if (previewUrl && isVideo) {
      return <VideoNodePreview url={playablePreviewUrl} title={data.title} poster={data.assetUrl ? resolveMediaPreviewUrl(data.assetUrl) : undefined} />;
    }
    return (
      <div className={`workflow-compact-media${isVideo ? ' is-video' : ''}`}>
        {previewUrl ? (
          isVideo ? <video className="nodrag nowheel" aria-label={`${data.title}预览`} src={previewUrl} poster={data.assetUrl} controls playsInline preload="metadata" /> : <img src={previewUrl} alt={data.title} />
        ) : (
          <span>{isVideo ? <CanvasIcon name="VideoCameraOutlined" /> : <CanvasIcon name="FileImageOutlined" />}</span>
        )}
      </div>
    );
  }

  if (data.kind === 'text') {
    return (
      <div className={`workflow-compact-text is-output nowheel${data.outputText ? ' has-output' : ' is-empty'}`}>
        {data.outputText ? (
          <p>{data.outputText}</p>
        ) : (
          <span className="workflow-text-output-empty">
            <CanvasIcon name="FileTextOutlined" />
            <small>生成结果将在这里显示</small>
          </span>
        )}
      </div>
    );
  }

  if (data.kind === 'scriptGenerator' || data.kind === 'prompt' || data.kind === 'storyboard' || data.kind === 'note') {
    // 执行结果优先于输入内容展示，脚本类节点跑完就能直接看到生成结果
    const generated = typeof data.outputText === 'string' && data.outputText.trim() ? data.outputText : '';
    const content = generated || data.prompt || (data.kind === 'storyboard' ? '暂无脚本内容' : '点击节点输入内容');
    return (
      <div className={`workflow-compact-text nowheel${data.kind === 'storyboard' ? ' is-resource' : ''}${generated ? ' has-output is-result' : ''}`}>
        <p>{content}</p>
      </div>
    );
  }

  if (data.kind === 'audio' || data.kind === 'music' || data.kind === 'voice') {
    const compactMusicMode = data.kind === 'music' || data.audioMode === 'music';
    return (
      <div className="workflow-compact-audio">
        {previewUrl
          ? <AudioNodePreview url={playablePreviewUrl} title={data.title} music={compactMusicMode} />
          : <>
              {compactMusicMode ? <CanvasIcon name="SoundOutlined" /> : <CanvasIcon name="AudioOutlined" />}
              <small>生成音频后可在这里试听</small>
            </>}
      </div>
    );
  }

  return (
    <div className={`workflow-node-overview${resourceKinds.has(data.kind) ? ' is-resource' : ''}`}>
      <span className={`workflow-node-hero kind-${data.kind}`}>{nodeIcons[data.kind]}</span>
      <div>
        <strong>{nodeMetric(data)}</strong>
        <small>{formatModelLabel(data.model) || data.skillCode || data.description}</small>
      </div>
    </div>
  );
};

const SelectionEditor = (props: EditorBodyProps) => {
  const { kind } = props.data;
  if (kind === 'text' || kind === 'scriptGenerator' || kind === 'prompt' || kind === 'storyboard' || kind === 'note') return <TextEditorBody {...props} />;
  if (kind === 'image') return <ImageEditorBody {...props} />;
  if (kind === 'video') return <VideoEditorBody {...props} />;
  if (kind === 'audio' || kind === 'music' || kind === 'voice') return <AudioEditorBody {...props} />;
  return null;
};

interface WorkflowNodeSelectionEditorProps {
  id: string;
  data: WorkflowNodeData;
  onStartCanvasSelection: EditorBodyProps['onStartCanvasSelection'];
}

export const WorkflowNodeSelectionEditor = memo(({ id, data, onStartCanvasSelection }: WorkflowNodeSelectionEditorProps) => {
  const updateNodeData = useWorkflowStore((state) => state.updateNodeData);
  const requestRun = useWorkflowStore((state) => state.requestRun);
  const isBusy = data.status === 'queued' || data.status === 'running';

  return (
    <div className="workflow-selection-editor">
      <SelectionEditor
        nodeId={id}
        data={data}
        isBusy={isBusy}
        onChange={(patch) => updateNodeData(id, patch)}
        onRun={() => requestRun(id)}
        onStartCanvasSelection={onStartCanvasSelection}
      />
    </div>
  );
});

WorkflowNodeSelectionEditor.displayName = 'WorkflowNodeSelectionEditor';

const WorkflowNodeCard = memo(({ id, data, selected }: NodeProps<WorkflowNode>) => {
  const openDirector = useWorkflowStore((state) => state.openDirector);
  const openCreativeLibrary = useWorkflowStore((state) => state.openCreativeLibrary);
  const isBusy = data.status === 'queued' || data.status === 'running';
  const progress = data.status === 'success' ? 100 : data.progress || 0;
  const canOpenEditor = isWorkflowEditorKind(data.kind);
  const role = nodeRole(data.kind);
  const isCharacterImage = data.kind === 'character' && Boolean(data.resourceViewLabel);

  return (
    <article aria-label={data.title} className={`workflow-node workflow-node-${data.kind} workflow-${role.key}-node${resourceKinds.has(data.kind) ? ' workflow-resource-node' : ''}${isCharacterImage ? ' workflow-character-image-node' : ''}${selected ? ' selected' : ''}${data.canvasPickState ? ` canvas-pick-${data.canvasPickState}` : ''}`}>
      <div className="workflow-node-card-shell">
        <Handle id="left" className="workflow-handle workflow-handle-target" type="target" position={Position.Left} isConnectableStart isConnectableEnd><CanvasIcon name="PlusOutlined" /></Handle>
        <header className="workflow-node-label">
          {data.stage ? <span className={`workflow-stage-tag stage-${data.stage.toLowerCase()}`}>{data.stage}</span> : null}
          <span className="workflow-node-icon" aria-hidden="true">{nodeIcons[data.kind]}</span>
          <strong>{data.title}</strong>
          <span className={`workflow-node-role is-${role.key}`}>{role.label}</span>
          {canOpenEditor ? <span className="workflow-node-edit-hint">点击编辑</span> : null}
          {isCharacterImage ? <button type="button" className="workflow-character-image-remove nodrag nopan" aria-label={`从画布移除：${data.title}`} title="仅移除此图，角色库原素材保留；可撤销" disabled={Boolean(data.canvasPickState)} onClick={event => {
            event.stopPropagation();
            useWorkflowStore.getState().onNodesChange([{ type: 'remove', id }]);
          }}><CanvasIcon name="CloseOutlined" aria-hidden /></button> : null}
          {data.status !== 'idle' ? (
            <span className={`workflow-node-status ${data.status}`} title={statusCopy[data.status]}>
              {statusIcon(data.status)}{statusCopy[data.status]}
            </span>
          ) : null}
        </header>
        <div className="workflow-node-body">
          {data.kind === 'director' ? (
            <div className="workflow-director-preview">
              {data.outputUrl || data.assetUrl ? (
                <img src={data.outputUrl || data.assetUrl} alt={`${data.title}机位截图`} />
              ) : (
                <div className="workflow-director-placeholder" aria-hidden="true">
                  <span className="workflow-director-frame"><CanvasIcon name="VideoCameraOutlined" /></span>
                  <strong>让创意先有一个机位</strong>
                  <small>布置场景 · 摆放角色 · 预演镜头</small>
                </div>
              )}
              <button
                type="button"
                className="workflow-director-open nodrag nopan"
                aria-label={`打开导演台：${data.title}`}
                aria-disabled={Boolean(data.canvasPickState)}
                onClick={(event) => {
                  if (data.canvasPickState) return;
                  event.stopPropagation();
                  openDirector(id);
                }}
              >
                <CanvasIcon name="VideoCameraOutlined" />{data.directorScene ? '进入导演台' : '开始布景'}<CanvasIcon name="ExpandAltOutlined" />
              </button>
            </div>
          ) : isCreativeResourceType(data.kind) ? (
            <div className="workflow-creative-resource-preview">
              {data.resourceCoverUrl || data.assetUrl ? <img src={data.resourceCoverUrl || data.assetUrl} alt={data.title} draggable={false} /> : <span>{nodeIcons[data.kind]}</span>}
              <button type="button" className="workflow-creative-resource-open nodrag nopan" disabled={Boolean(data.canvasPickState)} onClick={event => {
                event.stopPropagation();
                if (isCreativeResourceType(data.kind)) openCreativeLibrary(data.kind, { nodeId: id });
              }}><CanvasIcon name="AppstoreOutlined" />{isCharacterImage ? '更换此图' : data.creativeResourceId ? `更换${creativeResourceLabels[data.kind]}` : `打开${creativeResourceLabels[data.kind]}库`}</button>
            </div>
          ) : data.kind === 'scriptGenerator' ? (
            <ScriptNodeBody data={data} nodeId={id} selected={selected} />
          ) : <CompactNodePreview data={data} />}
          {data.status === 'failed' && data.errorMessage ? (
            <p className="workflow-node-error" title={String(data.errorMessage)}>{String(data.errorMessage)}</p>
          ) : null}
          {data.canvasPickState === 'selected' ? (
            <span className="workflow-node-pick-overlay"><CanvasIcon name="CheckOutlined" />取消选择</span>
          ) : data.canvasPickState === 'eligible' ? (
            <span className="workflow-node-pick-hint">{data.canvasPickMode === 'mark' ? '点击选择图片' : '点击添加参考'}</span>
          ) : null}
          {data.executionMode === 'batch' ? <span className="workflow-compact-badge">BATCH</span> : null}
          {isBusy || data.status === 'success' ? (
            <div className="workflow-node-progress" aria-label={`执行进度 ${progress}%`}>
              <i style={{ width: `${progress}%` }} /><span>{progress}%</span>
            </div>
          ) : null}
        </div>
        <Handle id="right" className="workflow-handle workflow-handle-source" type="source" position={Position.Right} isConnectableStart isConnectableEnd><CanvasIcon name="PlusOutlined" /></Handle>
      </div>
    </article>
  );
});

WorkflowNodeCard.displayName = 'WorkflowNodeCard';

export default WorkflowNodeCard;
