import { useEffect, useMemo, useState } from 'react';
import { Button, ConfigProvider, Input, Modal, Table, message, theme } from 'antd';
import { createPortal } from 'react-dom';
import CanvasIcon from './CanvasIcon';
import { scriptApi } from '../../../api/script';
import { storyboardApi } from '../../../api/storyboard';
import { assetApi } from '../../../api/asset';
import { canvasApi } from '../../../api/canvas';
import api from '../../../api/request';
import { useWorkflowStore } from '../../../stores/workflowStore';
import type { Script } from '../../../types/script';
import type { Shot } from '../../../types/storyboard';
import type { Asset } from '../../../types/asset';
import NewAssetDialog from './NewAssetDialog';
import AssetEditDrawer from './AssetEditDrawer';
import {
  injectRelevantAssetMentions,
  selectRelevantAssetsForShot,
} from '../../../utils/workflowAssetReferences';
import './script-workbench.css';

interface ScriptWorkbenchProps {
  nodeId: string;
  onClose: () => void;
}

const ASSET_GROUPS = [
  { type: 'character', label: '角色' },
  { type: 'scene', label: '场景' },
  { type: 'prop', label: '道具' },
];


/** 脚本正文是 Markdown 表格，解析成镜头行 */
const parseShotTable = (content: string): Shot[] => {
  const lines = String(content || '').split('\n').map((line) => line.trim()).filter((line) => line.startsWith('|'));
  if (lines.length < 3) return [];
  const cells = (line: string) => line.replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
  const headers = cells(lines[0]);
  const indexOf = (...names: string[]) => headers.findIndex((header) => names.some((name) => header.includes(name)));
  const iNo = indexOf('镜号');
  const iType = indexOf('景别');
  const iScene = indexOf('画面描述');
  const iLine = indexOf('台词', '对白', '旁白');
  const iDur = indexOf('时长');
  const iCamera = indexOf('运镜');
  const iPrompt = indexOf('提示词');
  const iSell = indexOf('卖点');
  return lines.slice(2).map((line, index) => {
    const row = cells(line);
    return {
      id: String(index + 1),
      number: Number(row[iNo] || index + 1) || index + 1,
      type: iType >= 0 ? row[iType] : '',
      scene: iScene >= 0 ? row[iScene] : '',
      line: iLine >= 0 ? row[iLine] : '',
      duration: iDur >= 0 ? row[iDur] : '',
      camera: iCamera >= 0 ? row[iCamera] : '',
      shotPrompt: iPrompt >= 0 ? row[iPrompt] : '',
      sellingPoint: iSell >= 0 ? row[iSell] : '',
      risk: 'low',
    } as Shot;
  }).filter((shot) => shot.scene || shot.line);
};

const MENTION_STOPS = ['，', '。', '、', '；', ':', '：', ' ', '\n'];

const STEPS = ['选择脚本', '准备资产', '合成提示词'];

const REFERENCE_IMAGE_RULES = [
  '参考图使用规则：',
  '- 角色参考图：只参考此图中的角色形象；不参考角度、构图、姿势、表情；若此参考图是角色多视图，则必须确保角色不能重复出现（除非明确要求角色分身）。',
  '- 场景参考图：只参考此图中的场景位置、大小、形状、结构关系；不参考角度、构图、多角色站位；氛围、色调、光影、元素风格等根据剧情内容酌情参考；若此参考图是场景多视图或全景多视图，则必须确保场景的空间结构合理，且符合客观逻辑，不允许出现镜像或复制等视觉效果。',
  '- 道具参考图：只参考此图中的道具大小、形状、结构；不参考角度、构图、位置；若此参考图是道具多视图，则必须确保其与角色、场景的关联符合客观逻辑。特别是书、信、手机、显示器、电脑、门、窗、贴纸、壁画等具有正反面或多角度差异的物品，必须符合正反面逻辑，尽量从多视图中提取适配当前视角的正面、反面或侧面。',
].join('\n');

const SCRIPT_TYPE_LABELS: Record<string, string> = {
  template: '模板脚本',
  original: '原创脚本',
  custom: '自定义脚本',
  viral: '爆款脚本',
  product: '产品脚本',
  marketing: '营销脚本',
};

const readDuration = (value?: string) => {
  const seconds = Number(String(value || '').replace(/[^0-9.]/g, ''));
  return Number.isFinite(seconds) && seconds > 0 ? `${seconds}s` : '—';
};

const asSentence = (value: string) => String(value || '').trim().replace(/[。！？!?；;，,]+$/, '');

const assetLinkedToScript = (asset: Asset, scriptId: string) => {
  try {
    const meta = JSON.parse(asset.metadataJson || '{}') as { scriptId?: string; scriptIds?: string[] };
    if (Array.isArray(meta.scriptIds)) return meta.scriptIds.map(String).includes(String(scriptId));
    return Boolean(meta.scriptId && String(meta.scriptId) === String(scriptId));
  } catch {
    return false;
  }
};

/** 脚本工作台：选脚本 → 选资产 → 合成提示词，最后批量铺分镜/视频节点 */
const ScriptWorkbench = ({ nodeId, onClose }: ScriptWorkbenchProps) => {
  const nodeData = useWorkflowStore.getState().nodes.find((item) => item.id === nodeId)?.data;
  const [step, setStep] = useState(0);
  const [scripts, setScripts] = useState<Script[]>([]);
  const [scriptId, setScriptId] = useState(String(nodeData?.scriptId || ''));
  const [scriptName, setScriptName] = useState(String(nodeData?.scriptName || ''));
  const [shots, setShots] = useState<Shot[]>([]);
  const [assets, setAssets] = useState<Record<string, Asset[]>>({});
  const [assetsLoaded, setAssetsLoaded] = useState(false);
  const [picked, setPicked] = useState<Record<string, string[]>>(
    (nodeData?.assetPicks && typeof nodeData.assetPicks === 'object'
      ? nodeData.assetPicks
      : { character: [], scene: [], prop: [] }) as Record<string, string[]>,
  );
  const [promptShot, setPromptShot] = useState<Shot | null>(null);
  const [synth, setSynth] = useState<Record<string, { imagePrompt: string; videoPrompt: string }>>(
    (nodeData?.shotPrompts && typeof nodeData.shotPrompts === 'object'
      ? nodeData.shotPrompts
      : {}) as Record<string, { imagePrompt: string; videoPrompt: string }>,
  );
  const [synthing, setSynthing] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [keyword, setKeyword] = useState('');
  const [page, setPage] = useState(1);
  const [pageData, setPageData] = useState<{ list: Script[]; total: number }>({ list: [], total: 0 });
  const [listLoading, setListLoading] = useState(false);
  const [newKind, setNewKind] = useState<'character' | 'scene' | 'prop' | null>(null);
  const [editing, setEditing] = useState<Asset | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; asset: Asset } | null>(null);
  const [synthingOne, setSynthingOne] = useState(false);
  const [promptMode, setPromptMode] = useState<'auto' | 'smart'>('auto');
  const [shotMenu, setShotMenu] = useState<{ x: number; y: number; shot: Shot } | null>(null);
  const [hover, setHover] = useState<{ x: number; y: number; name: string; url?: string } | null>(null);

  const storeProjectId = (useWorkflowStore.getState() as unknown as { projectId?: string }).projectId;
  const projectId = storeProjectId && storeProjectId !== 'draft'
    ? storeProjectId
    : window.localStorage.getItem('canvas.projectId') || '';

  useEffect(() => {
    if (!projectId) return;
    scriptApi.getList(projectId)
      .then(setScripts)
      .catch(() => setScripts([]));
  }, [projectId]);

  useEffect(() => {
    if (!pickerOpen || !projectId) return;
    setListLoading(true);
    scriptApi.getPage({ projectId, page, pageSize: 10, keyword: keyword.trim() || undefined })
      .then((result) => setPageData({ list: result.list || [], total: result.total || 0 }))
      .catch(() => setPageData({ list: [], total: 0 }))
      .finally(() => setListLoading(false));
  }, [pickerOpen, projectId, page, keyword]);

  useEffect(() => {
    if (!projectId) return;
    assetApi.list({ page: 1, pageSize: 60, projectId })
      .then((result) => {
        const grouped: Record<string, Asset[]> = { character: [], scene: [], prop: [] };
        (result.list || []).forEach((asset) => {
          const key = ASSET_GROUPS.some((group) => group.type === asset.type) ? asset.type : '';
          if (key) grouped[key].push(asset);
        });
        setAssets(grouped);
      })
      .catch(() => setAssets({}))
      .finally(() => setAssetsLoaded(true));
  }, [projectId]);

  const mark = (key: string, value: boolean) => {
    const node = useWorkflowStore.getState().nodes.find((item) => item.id === nodeId);
    const current = (node?.data.scriptSteps as Record<string, boolean>) || {};
    useWorkflowStore.getState().updateNodeData(nodeId, { scriptSteps: { ...current, [key]: value } });
  };

  useEffect(() => {
    if (!assetsLoaded) return;
    mark('assets', Object.values(picked).some((items) => Array.isArray(items) && items.length > 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetsLoaded, picked]);

  useEffect(() => {
    if (!assetsLoaded) return;
    const validIds = Object.fromEntries(ASSET_GROUPS.map((group) => [
      group.type,
      new Set((assets[group.type] || []).map((asset) => String(asset.id))),
    ])) as Record<string, Set<string>>;
    setPicked((current) => {
      let changed = false;
      const next = Object.fromEntries(ASSET_GROUPS.map((group) => {
        const existing = current[group.type] || [];
        const filtered = existing.filter((id) => validIds[group.type]?.has(String(id)));
        if (filtered.length !== existing.length) changed = true;
        return [group.type, filtered];
      })) as Record<string, string[]>;
      if (!changed) return current;
      const data = useWorkflowStore.getState().nodes.find((item) => item.id === nodeId)?.data;
      const perScript = (data?.scriptAssets && typeof data.scriptAssets === 'object'
        ? data.scriptAssets
        : {}) as Record<string, Record<string, string[]>>;
      useWorkflowStore.getState().updateNodeData(nodeId, {
        assetPicks: next,
        ...(scriptId ? { scriptAssets: { ...perScript, [String(scriptId)]: next } } : {}),
      });
      return next;
    });
  }, [assets, assetsLoaded, nodeId, scriptId]);

  useEffect(() => {
    if (!assetsLoaded || !scriptId) return;
    const data = useWorkflowStore.getState().nodes.find((item) => item.id === nodeId)?.data;
    const perScript = (data?.scriptAssets && typeof data.scriptAssets === 'object' ? data.scriptAssets : {}) as Record<string, Record<string, string[]>>;
    // A stored entry means the user has already reviewed this script's assets.
    if (Object.prototype.hasOwnProperty.call(perScript, String(scriptId))) return;
    const linked = Object.fromEntries(ASSET_GROUPS.map((group) => [
      group.type,
      (assets[group.type] || []).filter((asset) => assetLinkedToScript(asset, scriptId)).map((asset) => asset.id),
    ])) as Record<string, string[]>;
    if (!Object.values(linked).some((items) => items.length)) return;
    setPicked(linked);
    const currentSteps = (data?.scriptSteps && typeof data.scriptSteps === 'object' ? data.scriptSteps : {}) as Record<string, boolean>;
    useWorkflowStore.getState().updateNodeData(nodeId, {
      assetPicks: linked,
      scriptAssets: { ...perScript, [String(scriptId)]: linked },
      scriptSteps: { ...currentSteps, assets: true },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assetsLoaded, assets, scriptId, nodeId]);


  const loadShots = async (id: string, name?: string) => {
    // 切换脚本后，资产和提示词都按新脚本重新开始
    if (id !== scriptId) {
      const data = useWorkflowStore.getState().nodes.find((item) => item.id === nodeId)?.data;
      const perScriptAssets = (data?.scriptAssets && typeof data.scriptAssets === 'object' ? data.scriptAssets : {}) as Record<string, Record<string, string[]>>;
      const perScriptPrompts = (data?.scriptPrompts && typeof data.scriptPrompts === 'object' ? data.scriptPrompts : {}) as Record<string, Record<string, { imagePrompt: string; videoPrompt: string }>>;
      const restoredPicks = perScriptAssets[id] || { character: [], scene: [], prop: [] };
      const restoredPrompts = perScriptPrompts[id] || {};
      setPicked(restoredPicks);
      setSynth(restoredPrompts);
      useWorkflowStore.getState().updateNodeData(nodeId, {
        assetPicks: restoredPicks,
        shotPrompts: restoredPrompts,
        scriptSteps: {
          shots: false,
          assets: Object.values(restoredPicks).some((items) => (items || []).length > 0),
          prompts: Object.keys(restoredPrompts).length > 0,
        },
      });
    }
    setScriptId(id);
    if (name) setScriptName(name);
    try {
      let list: Shot[] = [];
      try {
        const script = await scriptApi.getById(id);
        list = parseShotTable(script?.content || '');
      } catch {
        list = [];
      }
      if (!list.length) {
        const board = await storyboardApi.getByScriptId(id).catch(() => null);
        list = board?.shots || [];
      }
      setShots(list);
      mark('shots', Boolean(list.length));
      useWorkflowStore.getState().updateNodeData(nodeId, {
        scriptId: id,
        scriptCount: list.length,
        scriptShots: list.map((shot, index) => ({
          number: shot.number ?? index + 1,
          scene: shot.scene,
          type: shot.type,
          duration: shot.duration,
          line: shot.line,
          camera: (shot as unknown as Record<string, string>).camera || '',
          shotPrompt: (shot as unknown as Record<string, string>).shotPrompt || '',
          sellingPoint: (shot as unknown as Record<string, string>).sellingPoint || '',
        })),
        ...(name ? { scriptName: name } : {}),
      });
    } catch {
      setShots([]);
    }
  };

  const selectedAssets = useMemo(() => ASSET_GROUPS.flatMap((group) => (assets[group.type] || [])
    .filter((asset) => (picked[group.type] || []).includes(asset.id))
    .map((asset) => {
      let description = '';
      try { description = String(JSON.parse(asset.metadataJson || '{}').description || ''); } catch { description = ''; }
      return {
        id: String(asset.id),
        name: asset.name,
        type: group.type as 'character' | 'scene' | 'prop',
        previewUrl: asset.previewUrl,
        description,
      };
    })), [assets, picked]);

  const referencesForShot = (shot: Shot) => selectRelevantAssetsForShot(selectedAssets, shot);

  const enrichPromptWithAssets = (value: string, shot: Shot) => {
    const text = String(value || '').trim();
    const references = referencesForShot(shot);
    const relevantNames = new Set(references.map((asset) => asset.name));
    let sanitized = '';
    let index = 0;
    while (index < text.length) {
      const at = text.indexOf('@', index);
      if (at < 0) {
        sanitized += text.slice(index);
        break;
      }
      sanitized += text.slice(index, at);
      let cursor = at + 1;
      while (cursor < text.length && !MENTION_STOPS.includes(text[cursor])) cursor += 1;
      const name = text.slice(at + 1, cursor);
      sanitized += relevantNames.has(name) ? `@${name}` : name;
      index = cursor;
    }
    return injectRelevantAssetMentions(sanitized, references);
  };

  const buildAutoPrompts = (shot: Shot) => {
    const references = referencesForShot(shot);
    const camera = (shot as unknown as Record<string, string>).camera || '固定';
    const shotPrompt = (shot as unknown as Record<string, string>).shotPrompt || '';
    const sellingPoint = (shot as unknown as Record<string, string>).sellingPoint || '';
    const visualDescription = asSentence(
      injectRelevantAssetMentions(shot.scene || shotPrompt, references),
    );
    const actionDescription = asSentence(
      injectRelevantAssetMentions(shot.scene, references),
    );
    const imagePrompt = [
      visualDescription,
      `景别：${shot.type || '中景'}，运镜：${camera}`,
      shot.line ? `台词情绪：${asSentence(String(shot.line).replace(/\*\*/g, ''))}` : '',
      sellingPoint ? `卖点表达：${asSentence(sellingPoint)}` : '',
      '主体与参考文件一致，构图稳定，光线自然，真实商业视频质感',
      `时长：${readDuration(shot.duration)}`,
    ].filter(Boolean).join('。\n');
    const byType = (type: 'character' | 'scene' | 'prop') => references
      .filter((asset) => asset.type === type)
      .map((asset) => `@${asset.name}${asset.description ? `，${asset.description}` : ''}`)
      .join('\n');
    const videoPrompt = [
      `出场角色：\n${byType('character') || '无明确角色'}`,
      `背景场景：\n${[byType('scene'), byType('prop')].filter(Boolean).join('\n') || '按画面描述保持环境一致'}`,
      `动作与运镜：\n${actionDescription}。镜头${camera}，动作自然连贯，情绪符合台词节奏，时长${readDuration(shot.duration)}。`,
      REFERENCE_IMAGE_RULES,
    ].join('\n\n---\n\n');
    return { imagePrompt, videoPrompt };
  };

  const promptOf = (shot: Shot) => [
    asSentence(injectRelevantAssetMentions(shot.scene, referencesForShot(shot))),
    `景别：${shot.type || '中景'}`,
    `运镜：${(shot as unknown as Record<string, string>).camera || '固定'}`,
    `时长：${readDuration(shot.duration)}`,
    shot.line ? `旁白：${asSentence(String(shot.line))}` : '',
    '画面一致、光线自然、构图稳定',
  ].filter(Boolean).join('。');

  const persistShotPrompts = async (next: Record<string, { imagePrompt: string; videoPrompt: string }>) => {
    const current = useWorkflowStore.getState();
    const data = current.nodes.find((item) => item.id === nodeId)?.data;
    const perScript = (data?.scriptPrompts && typeof data.scriptPrompts === 'object'
      ? data.scriptPrompts
      : {}) as Record<string, Record<string, { imagePrompt: string; videoPrompt: string }>>;
    const currentSteps = (data?.scriptSteps && typeof data.scriptSteps === 'object'
      ? data.scriptSteps
      : {}) as Record<string, boolean>;
    const promptsRevision = Math.max(Date.now(), Number(data?.promptsRevision || 0) + 1);
    const patch = {
      shotPrompts: next,
      scriptPrompts: { ...perScript, [String(scriptId)]: next },
      scriptSteps: { ...currentSteps, prompts: Object.keys(next).length >= shots.length },
      promptsRevision,
    };
    current.updateNodeData(nodeId, patch);
    current.syncShotBatchPrompts(nodeId, next);
    if (current.projectKey && current.projectKey !== 'draft') {
      try {
        await canvasApi.patchNodeData(current.projectKey, nodeId, patch);
      } catch (error) {
        message.error(`提示词已生成，但保存失败：${error instanceof Error ? error.message : '请重试'}`);
        throw error;
      }
    }
  };

  useEffect(() => {
    if (scriptId) void loadShots(scriptId, String(nodeData?.scriptName || ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map: Record<string, string> = {};
    ASSET_GROUPS.forEach((group) => (assets[group.type] || []).forEach((asset) => {
      if (asset.previewUrl) map[asset.name] = asset.previewUrl;
    }));
    if (Object.keys(map).length) {
      useWorkflowStore.getState().updateNodeData(nodeId, { assetRefs: map });
    }
  }, [assets, nodeId]);

  useEffect(() => {
    useWorkflowStore.getState().updateNodeData(nodeId, { selectedAssets });
  }, [nodeId, selectedAssets]);

  const normalizeName = (value: string) => String(value || '').replace(/\.[^.]+$/, '').replace(/\s+/g, '').toLowerCase();
  const assetPreview = new Map<string, string>();
  ASSET_GROUPS.forEach((group) => (assets[group.type] || []).forEach((asset) => {
    if (asset.previewUrl) assetPreview.set(normalizeName(asset.name), asset.previewUrl);
  }));
  const mentionAssets = ASSET_GROUPS
    .flatMap((group) => assets[group.type] || [])
    .filter((asset) => asset.name && asset.previewUrl)
    .sort((left, right) => right.name.length - left.name.length);

  const renderPrompt = (text: string) => {
    const value = String(text || '');
    const nodes: JSX.Element[] = [];
    let index = 0;
    while (index < value.length) {
      const at = value.indexOf('@', index);
      if (at < 0) { nodes.push(<span key={`t${index}`}>{value.slice(index)}</span>); break; }
      if (at > index) nodes.push(<span key={`t${index}`}>{value.slice(index, at)}</span>);
      const matched = mentionAssets.find((asset) => value.startsWith(asset.name, at + 1));
      if (!matched) {
        nodes.push(<span key={`t${at}`}>@</span>);
        index = at + 1;
        continue;
      }
      nodes.push(
        <span
          key={`m${at}`}
          className="script-mention"
          onMouseEnter={(event) => setHover({
            x: event.clientX,
            y: event.clientY,
            name: matched.name,
            url: assetPreview.get(normalizeName(matched.name)),
          })}
          onMouseLeave={() => setHover(null)}
        >
          @{matched.name}
        </span>,
      );
      index = at + 1 + matched.name.length;
    }
    return nodes;
  };

  const sleep = (ms: number) => new Promise((resolve) => { window.setTimeout(resolve, ms); });

  const synthesize = async () => {
    if (!shots.length || synthing) return;
    setSynthing(true);
    try {
      if (promptMode === 'auto') {
        const next = Object.fromEntries(shots.map((shot) => [
          String(shot.number),
          buildAutoPrompts(shot),
        ]));
        setSynth(next);
        await persistShotPrompts(next);
        message.success('已按镜号自动拼接并保存全部提示词');
        return;
      }
      const payload = {
        shots: shots.map((shot, index) => ({
          number: shot.number ?? index + 1,
          scene: shot.scene,
          type: shot.type,
          duration: shot.duration,
          line: shot.line,
          camera: (shot as unknown as Record<string, string>).camera || '',
          shotPrompt: (shot as unknown as Record<string, string>).shotPrompt || '',
          sellingPoint: (shot as unknown as Record<string, string>).sellingPoint || '',
        })),
        assets: selectedAssets,
      };
      const created = await api.post('/shot-prompts/jobs', payload) as unknown as { jobId: string };
      const jobId = created?.jobId;
      if (!jobId) {
        message.warning('任务创建失败');
        return;
      }
      let lastCount = 0;
      let idleRounds = 0;
      for (let round = 0; round < 300; round += 1) {
        await sleep(2000);
        const state = await api.get(`/shot-prompts/jobs/${jobId}`) as unknown as {
          status: string;
          done: number;
          total: number;
          prompts: Array<{ number: number; imagePrompt: string; videoPrompt: string }>;
        };
        const prompts = Array.isArray(state?.prompts) ? state.prompts : [];
        if (prompts.length) {
          const next: Record<string, { imagePrompt: string; videoPrompt: string }> = {};
          prompts.forEach((row) => {
            const shot = shots.find((item) => Number(item.number) === Number(row.number)) || shots[0];
            next[String(row.number)] = {
              imagePrompt: enrichPromptWithAssets(row.imagePrompt, shot),
              videoPrompt: enrichPromptWithAssets(row.videoPrompt, shot),
            };
          });
          setSynth(next);
          await persistShotPrompts(next);
          message.success(`已生成并保存第 ${Object.keys(next).join('、')} 镜提示词`);
        }
        // 全部镜头都拿到、或后端报告批次已全部完成，都立即停止
        if (prompts.length >= shots.length
          || (typeof state?.done === 'number' && typeof state?.total === 'number' && state.total > 0 && state.done >= state.total)) {
          mark('prompts', true);
          break;
        }
        if (state?.status === 'done' || state?.status === 'missing') {
          mark('prompts', prompts.length > 0);
          break;
        }
        // 连续 30 秒没有新增结果就放弃，避免一直转圈
        idleRounds = prompts.length > lastCount ? 0 : idleRounds + 1;
        lastCount = prompts.length;
        if (idleRounds >= 10) {
          message.warning('合成超时，已完成的部分已保留');
          mark('prompts', prompts.length > 0);
          break;
        }
      }
    } catch (error) {
      message.error(`合成失败：${error instanceof Error ? error.message : '请检查模型配置'}`);
    } finally {
      setSynthing(false);
    }
  };

  const synthesizeOne = async (shot: Shot) => {
    if (synthingOne) return;
    setSynthingOne(true);
    try {
      if (promptMode === 'auto') {
        const next = { ...synth, [String(shot.number)]: buildAutoPrompts(shot) };
        setSynth(next);
        await persistShotPrompts(next);
        message.success(`第 ${shot.number} 镜提示词已自动拼接并保存`);
        return;
      }
      const rows = await api.post('/shot-prompts', {
        shots: [{
          number: shot.number,
          scene: shot.scene,
          type: shot.type,
          duration: shot.duration,
          line: shot.line,
          camera: (shot as unknown as Record<string, string>).camera || '',
          shotPrompt: (shot as unknown as Record<string, string>).shotPrompt || '',
          sellingPoint: (shot as unknown as Record<string, string>).sellingPoint || '',
        }],
        assets: selectedAssets,
      }, { timeout: 180000 }) as unknown;
      const list = (Array.isArray(rows) ? rows : (rows as { prompts?: unknown })?.prompts) as
        Array<{ number: number; imagePrompt: string; videoPrompt: string }> | undefined;
      const row = list?.[0];
      if (!row) {
        message.warning('没有拿到提示词，请重试');
        return;
      }
      const key = String(shot.number);
      const next = {
        ...synth,
        [key]: {
          imagePrompt: enrichPromptWithAssets(row.imagePrompt, shot),
          videoPrompt: enrichPromptWithAssets(row.videoPrompt, shot),
        },
      };
      setSynth(next);
      await persistShotPrompts(next);
      message.success(`第 ${shot.number} 镜提示词已生成并保存`);
    } catch (error) {
      message.error(`合成失败：${error instanceof Error ? error.message : '请检查模型配置'}`);
    } finally {
      setSynthingOne(false);
    }
  };

  const promptFor = (shot: Shot, index: number) => synth[String(shot.number ?? index + 1)];

  const toggleAsset = (type: string, id: string) => {
    setPicked((current) => {
      const list = current[type] || [];
      const next = { ...current, [type]: list.includes(id) ? list.filter((item) => item !== id) : [...list, id] };
      mark('assets', Object.values(next).some((items) => items.length > 0));
      const data = useWorkflowStore.getState().nodes.find((item) => item.id === nodeId)?.data;
      const perScript = (data?.scriptAssets && typeof data.scriptAssets === 'object' ? data.scriptAssets : {}) as Record<string, Record<string, string[]>>;
      useWorkflowStore.getState().updateNodeData(nodeId, {
        assetPicks: next,
        scriptAssets: { ...perScript, [String(scriptId)]: next },
      });
      return next;
    });
  };

  return createPortal(
    <div className="script-workbench" role="dialog" aria-label="脚本工作台">
      <div className="script-workbench-panel">
      <header className="script-workbench-head">
        <div className="script-workbench-steps">
          {STEPS.map((label, index) => (
            <button
              type="button"
              key={label}
              className={`script-step${index === step ? ' is-active' : ''}${index < step ? ' is-done' : ''}`}
              onClick={() => setStep(index)}
            >
              <i>{index + 1}</i>{label}
            </button>
          ))}
        </div>
        <button type="button" className="script-workbench-close" aria-label="关闭" onClick={onClose}>
          <CanvasIcon name="CloseOutlined" />
        </button>
      </header>

      <div className="script-workbench-body">
        {step === 0 ? (
          <div className="script-step-one">
            <div className="script-picker">
              <span className="script-picker-label">选择脚本</span>
              <Button size="large" onClick={(event) => { event.stopPropagation(); setPickerOpen(true); }}>{scriptName || '选择脚本'}</Button>
              {shots.length ? <small>共 {shots.length} 个镜头</small> : null}
            </div>
            {shots.length ? (
              <table className="script-shot-table">
                <thead>
                  <tr><th>镜号</th><th>时长</th><th>画面描述</th><th>景别</th><th>对白/旁白</th><th>最终提示词</th><th>操作</th></tr>
                </thead>
                <tbody>
                  {shots.map((shot, index) => (
                    <tr key={shot.id || index}>
                      <td>{shot.number ?? index + 1}</td>
                      <td>{readDuration(shot.duration)}</td>
                      <td>{shot.scene}</td>
                      <td>{shot.type || '—'}</td>
                      <td>{shot.line || '—'}</td>
                      <td className="script-final-prompt">
                        <div className="script-final-cell">
                          <span>{promptFor(shot, index)?.imagePrompt ? '已生成提示词' : '待生成提示词'}</span>
                          <button type="button" onClick={() => setPromptShot(shot)}>查看</button>
                        </div>
                      </td>
                      <td className="script-row-actions">
                        <button
                          type="button"
                          aria-label="更多操作"
                          onClick={(event) => setShotMenu({ x: event.clientX, y: event.clientY, shot })}
                        >⋯</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="script-empty">
                {scripts.length
                  ? '选择上面的脚本后，这里会加载它的镜头表'
                  : '这块画布还没关联到项目，或项目里还没有脚本。先在项目里生成脚本，再回到画布打开脚本节点。'}
              </p>
            )}
          </div>
        ) : null}

        {step === 1 ? (
          <div className="script-assets">
            {ASSET_GROUPS.map((group) => (
              <section key={group.type}>
                <strong>{group.label}</strong>
                <div className="script-asset-grid">
                  <button type="button" className="script-asset-add" onClick={() => setNewKind(group.type as 'character' | 'scene' | 'prop')}>
                    <span>＋</span>
                    <small>新增</small>
                  </button>
                  {(assets[group.type] || []).filter((asset) => {
                    if (!scriptId) return true;
                    try {
                      const meta = JSON.parse(asset.metadataJson || '{}') as { scriptId?: string; scriptIds?: string[] };
                      const hasRelation = Array.isArray(meta.scriptIds) || typeof meta.scriptId === 'string';
                      const linked = Array.isArray(meta.scriptIds)
                        ? meta.scriptIds.map(String)
                        : meta.scriptId ? [String(meta.scriptId)] : [];
                      // 有 scriptIds 字段就严格按关系判断（空数组 = 已从所有脚本移除）；
                      // 完全没有关系字段的历史资产才放行
                      if (!hasRelation) return true;
                      return linked.includes(String(scriptId));
                    } catch {
                      return true;
                    }
                  }).map((asset) => (
                    <button
                      type="button"
                      key={asset.id}
                      className={(picked[group.type] || []).includes(asset.id) ? 'is-picked' : ''}
                      onClick={() => toggleAsset(group.type, asset.id)}
                      onDoubleClick={() => setEditing(asset)}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setMenu({ x: event.clientX, y: event.clientY, asset });
                      }}
                      title="双击编辑"
                    >
                      {asset.previewUrl ? <img src={asset.previewUrl} alt={asset.name} /> : <span />}
                      <small>{asset.name}</small>
                    </button>
                  ))}
                  {!(assets[group.type] || []).length ? <p>暂无{group.label}资产</p> : null}
                </div>
              </section>
            ))}
          </div>
        ) : null}

        {step === 2 ? (
          <div className="script-step-one">
            <table className="script-shot-table">
              <thead>
                <tr><th>镜号</th><th>时长</th><th>画面描述</th><th>景别</th><th>对白/旁白</th><th>最终提示词</th><th>操作</th></tr>
              </thead>
              <tbody>
                {shots.map((shot, index) => (
                  <tr key={shot.id || index}>
                    <td>{shot.number ?? index + 1}</td>
                    <td>{readDuration(shot.duration)}</td>
                    <td>{shot.scene}</td>
                    <td>{shot.type || '—'}</td>
                    <td>{shot.line || '—'}</td>
                    <td className="script-final-prompt">
                      <div className="script-final-cell">
                        <span>{promptFor(shot, index)?.imagePrompt ? '已生成提示词' : '待生成提示词'}</span>
                        <button type="button" onClick={() => setPromptShot(shot)}>查看</button>
                      </div>
                    </td>
                    <td className="script-row-actions">
                      <button
                        type="button"
                        aria-label="更多操作"
                        onClick={(event) => setShotMenu({ x: event.clientX, y: event.clientY, shot })}
                      >⋯</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!shots.length ? <p className="script-empty">还没有镜头，先回到第 1 步选择脚本</p> : null}
            <div className="script-step2-footer">
              <div className="script-prompt-mode" role="radiogroup" aria-label="提示词生成模式">
                <button type="button" aria-pressed={promptMode === 'auto'} className={promptMode === 'auto' ? 'is-active' : ''} onClick={() => setPromptMode('auto')}>自动拼接</button>
                <button type="button" aria-pressed={promptMode === 'smart'} className={promptMode === 'smart' ? 'is-active' : ''} onClick={() => setPromptMode('smart')}>智能合成</button>
              </div>
              <Button type="primary" loading={synthing} onClick={() => { void synthesize(); }}>
                {promptMode === 'auto' ? '立即拼接全部提示词' : '一键智能合成全部提示词'}
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      </div>
      {step < 2 ? (
        <footer className="script-workbench-footer">
          <small>资产已选定后可以继续合成提示词</small>
          <Button type="primary" onClick={() => setStep(step + 1)}>下一步：{STEPS[step + 1]}</Button>
        </footer>
      ) : null}
      {shotMenu ? (
        <>
          <div className="script-asset-menu-backdrop" onClick={() => setShotMenu(null)} onContextMenu={(event) => { event.preventDefault(); setShotMenu(null); }} />
          <div className="script-asset-menu" style={{ left: shotMenu.x, top: shotMenu.y }}>
            <button
              type="button"
              onClick={() => { setPromptShot(shotMenu.shot); setShotMenu(null); }}
            >
              查看
            </button>
            <button
              type="button"
              className="is-danger"
              onClick={() => {
                const key = String(shotMenu.shot.number);
                const next = { ...synth };
                delete next[key];
                setSynth(next);
                void persistShotPrompts(next).catch(() => undefined);
                setShotMenu(null);
              }}
            >
              删除
            </button>
          </div>
        </>
      ) : null}
      {hover ? (
        <div className="script-mention-preview" style={{ left: hover.x + 12, top: hover.y + 12 }}>
          {hover.url
            ? <img src={hover.url} alt={hover.name} />
            : <span>@{hover.name}<br /><em>未绑定资产</em></span>}
        </div>
      ) : null}
      {menu ? (
        <>
          <div className="script-asset-menu-backdrop" onClick={() => setMenu(null)} onContextMenu={(event) => { event.preventDefault(); setMenu(null); }} />
          <div className="script-asset-menu" style={{ left: menu.x, top: menu.y }}>
            <button type="button" onClick={() => { setEditing(menu.asset); setMenu(null); }}>编辑</button>
            <button
              type="button"
              className="is-danger"
              onClick={() => {
                const target = menu.asset;
                setMenu(null);
                const patchRemoved = (asset: Asset): Promise<unknown> => {
                  let meta: Record<string, unknown> = {};
                  try { meta = asset.metadataJson ? JSON.parse(asset.metadataJson) : {}; } catch { meta = {}; }
                  const linked = Array.isArray(meta.scriptIds)
                    ? (meta.scriptIds as string[]).map(String)
                    : meta.scriptId ? [String(meta.scriptId)] : [];
                  const nextMeta = {
                    ...meta,
                    scriptId: undefined,
                    scriptIds: linked.filter((id) => id !== String(scriptId)),
                  };
                  return assetApi.update(asset.id, {
                    name: asset.name,
                    type: asset.type,
                    projectId,
                    previewUrl: asset.previewUrl,
                    metadataJson: JSON.stringify(nextMeta),
                  } as unknown as Parameters<typeof assetApi.update>[1]);
                };
                patchRemoved(target)
                  .then(() => assetApi.list({ page: 1, pageSize: 60, projectId }))
                  .then((result) => {
                    const grouped: Record<string, Asset[]> = { character: [], scene: [], prop: [] };
                    (result.list || []).forEach((asset) => { if (grouped[asset.type]) grouped[asset.type].push(asset); });
                    setAssets(grouped);
                  })
                  .catch(() => message.error('移除失败'));
              }}
            >
              删除
            </button>
          </div>
        </>
      ) : null}
      <AssetEditDrawer
        asset={editing}
        projectId={projectId}
        onClose={() => setEditing(null)}
        onSaved={() => assetApi.list({ page: 1, pageSize: 60, projectId }).then((result) => {
          const grouped: Record<string, Asset[]> = { character: [], scene: [], prop: [] };
          (result.list || []).forEach((asset) => { if (grouped[asset.type]) grouped[asset.type].push(asset); });
          setAssets(grouped);
        }).catch(() => undefined)}
      />
      {newKind ? (
        <NewAssetDialog
          open
          kind={newKind}
          projectId={projectId}
          scriptId={scriptId}
          title={`新增${ASSET_GROUPS.find((item) => item.type === newKind)?.label || '资产'}`}
          onClose={() => setNewKind(null)}
          onCreated={(assetId) => {
            if (assetId && newKind) toggleAsset(newKind, assetId);
            assetApi.list({ page: 1, pageSize: 60, projectId }).then((result) => {
              const grouped: Record<string, Asset[]> = { character: [], scene: [], prop: [] };
              (result.list || []).forEach((asset) => {
                if (grouped[asset.type]) grouped[asset.type].push(asset);
              });
              setAssets(grouped);
            }).catch(() => undefined);
          }}
        />
      ) : null}
      <ConfigProvider theme={{ algorithm: theme.darkAlgorithm, token: { colorBgElevated: '#1c1c1c', colorText: '#e2e2e2', colorBorder: '#3a3a3a', borderRadius: 8 } }}>
      <Modal
        className="script-picker-modal"
        open={pickerOpen}
        title="选择脚本"
        footer={null}
        width={720}
        styles={{ content: { background: '#1c1c1c' }, header: { background: '#1c1c1c', marginBottom: 12 } }}
        zIndex={2000}
        getContainer={() => document.body}
        rootClassName="script-picker-modal"
        onCancel={() => setPickerOpen(false)}
        destroyOnHidden
      >
        <div className="script-picker-search">
          <Input
            allowClear
            placeholder="搜索脚本名称"
            value={keyword}
            onChange={(event) => setKeyword(event.target.value)}
            onPressEnter={() => setPage(1)}
          />
          <Button type="primary" onClick={() => setPage(1)}>搜索</Button>
        </div>
        <Table
          size="small"
          rowKey="id"
          loading={listLoading}
          dataSource={pageData.list}
          rowClassName={(record) => (record.id === scriptId ? 'script-row-active' : '')}
          onRow={(record) => ({
            onClick: () => {
              setScriptName(record.name);
              setPickerOpen(false);
              void loadShots(record.id, record.name);
            },
          })}
          columns={[
            { title: '脚本名称', dataIndex: 'name', ellipsis: true },
            {
              title: '类型',
              dataIndex: 'type',
              width: 110,
              render: (value: string) => SCRIPT_TYPE_LABELS[value] || value || '—',
            },
            { title: '更新时间', dataIndex: 'updatedAt', width: 180 },
          ]}
          locale={{ emptyText: '没有匹配的脚本' }}
          pagination={{
            current: page,
            pageSize: 10,
            total: pageData.total,
            showSizeChanger: false,
            showTotal: (total) => `共 ${total} 个脚本`,
            onChange: setPage,
          }}
        />
      </Modal>
      </ConfigProvider>
      {promptShot ? (
        <div className="script-prompt-modal" role="dialog" aria-label="镜头最终提示词">
          <header>
            <strong>第 {promptShot.number} 镜：最终提示词</strong>
            <button type="button" aria-label="关闭" onClick={() => setPromptShot(null)}><CanvasIcon name="CloseOutlined" /></button>
          </header>
          <div className="script-prompt-body">
            <div className="script-prompt-section">
              <div className="script-prompt-head"><span>分镜提示词</span><small>自动保存</small></div>
              <div className="script-prompt-render">
                {renderPrompt(promptFor(promptShot, shots.indexOf(promptShot))?.imagePrompt || promptOf(promptShot))}
              </div>
            </div>
            <div className="script-prompt-section">
              <div className="script-prompt-head"><span>视频运动提示词</span><small>自动保存</small></div>
              <div className="script-prompt-render">
                {renderPrompt(promptFor(promptShot, shots.indexOf(promptShot))?.videoPrompt || '')}
              </div>
            </div>
          </div>
          <footer className="script-prompt-footer">
            <div className="script-prompt-mode" role="radiogroup" aria-label="提示词生成模式">
              <button type="button" aria-pressed={promptMode === 'auto'} className={promptMode === 'auto' ? 'is-active' : ''} onClick={() => setPromptMode('auto')}>自动拼接</button>
              <button type="button" aria-pressed={promptMode === 'smart'} className={promptMode === 'smart' ? 'is-active' : ''} onClick={() => setPromptMode('smart')}>智能合成</button>
            </div>
            <span className="script-prompt-cost">{promptMode === 'auto' ? '即时生成' : '⚡ 6'}</span>
            <Button type="primary" loading={synthingOne} onClick={() => { void synthesizeOne(promptShot); }}>
              {promptMode === 'auto' ? '立即拼接提示词' : '智能合成提示词'}
            </Button>
          </footer>
        </div>
      ) : null}
    </div>,
    document.body,
  );
};

export default ScriptWorkbench;
