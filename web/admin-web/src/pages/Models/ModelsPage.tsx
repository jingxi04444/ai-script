import { useEffect, useMemo, useState } from 'react';
import { Bot, Plus, RefreshCcw, Trash2 } from 'lucide-react';
import { providerApi, type Provider } from '../../api/provider';
import { DEFAULT_PAGE_SIZE, EmptyState, Modal, PageHeader, Pagination, SectionCard, StatusBadge } from '../../components/common/AdminUI';
import { useAdminShell } from '../../components/Layout/adminShell';
import { optionalNumberFromInput } from '../../utils/form';
import './models-page.css';

type ThinkingMode = 'default' | 'enabled' | 'disabled';
type ReasoningEffort = 'default' | 'high' | 'max';
type ProviderForm = Partial<Provider> & {
  thinkingMode?: ThinkingMode;
  reasoningEffort?: ReasoningEffort;
};

const emptyForm: ProviderForm = {
  providerName: '',
  providerType: '',
  platform: '',
  endpointUrl: '',
  priority: 1,
  timeoutMs: 180000,
  retryCount: 1,
  configJson: '',
  thinkingMode: 'default',
  reasoningEffort: 'default',
  apiKey: '',
  status: 1,
};

const parseProviderConfig = (configJson?: string) => {
  if (!configJson?.trim()) return {} as Record<string, unknown>;
  const parsed = JSON.parse(configJson) as unknown;
  if (!parsed || Array.isArray(parsed) || typeof parsed !== 'object') throw new Error('扩展配置必须是 JSON 对象');
  return parsed as Record<string, unknown>;
};

const thinkingSettingsFromConfig = (config: Record<string, unknown>): Pick<ProviderForm, 'thinkingMode' | 'reasoningEffort'> => {
  const thinking = config.thinking;
  const thinkingType = thinking && typeof thinking === 'object' && !Array.isArray(thinking)
    ? (thinking as { type?: unknown }).type
    : thinking;
  const thinkingMode = thinkingType === 'enabled' || thinkingType === 'disabled' ? thinkingType : 'default';
  const effort = config.reasoning_effort;
  const reasoningEffort = effort === 'high' || effort === 'max' ? effort : 'default';
  return { thinkingMode, reasoningEffort };
};

const readThinkingSettings = (configJson?: string) => {
  try {
    return thinkingSettingsFromConfig(parseProviderConfig(configJson));
  } catch {
    return { thinkingMode: 'default' as ThinkingMode, reasoningEffort: 'default' as ReasoningEffort };
  }
};

/** 各 Provider 客户端统一读取 config_json.model，这里把它拉出来做可视化编辑 */
const readConfigModel = (configJson?: string) => {
  try {
    const value = parseProviderConfig(configJson).model;
    if (value === undefined || value === null) return '';
    return typeof value === 'string' ? value : String(value);
  } catch {
    return '';
  }
};

/** 新增提供商时可选的能力类型，与后端 provider_type 取值一致 */
const PROVIDER_TYPES = [
  { value: 'llm', label: '文本（llm）' },
  { value: 'image', label: '图片（image）' },
  { value: 'vision', label: '图片-兼容（vision）' },
  { value: 'video', label: '视频（video）' },
  { value: 'tts', label: '配音（tts）' },
  { value: 'music', label: '音乐（music）' },
  { value: 'asr', label: '语音识别（asr）' },
  { value: 'editor', label: '剪辑（editor）' },
  { value: 'video_editor', label: '剪辑-兼容（video_editor）' },
  { value: 'video_parse', label: '视频解析（video_parse）' },
  { value: 'pay', label: '支付（pay）' },
];

/** 字段名建议，允许自由输入 */
const FIELD_SUGGESTIONS = [
  'aspect_ratio', 'size', 'image_size', 'n', 'quality', 'format',
  'duration', 'ratio', 'resolution', 'generate_audio', 'output_format',
  'watermark', 'seed', 'negative_prompt', 'omni_reference_task_type',
  'service_tier', 'return_last_frame', 'execution_expires_after', 'priority',
  'sample_rate',
];

/** 图片/视频的常用参数模板，一键填入，避免每次手写 */
const PRESET_TEMPLATES: Record<'image' | 'video', ModelParamRow[]> = {
  image: [
    { name: '画面比例', field: 'aspect_ratio', value: '16:9, 9:16, 1:1', asParam: true, showInCanvas: true },
    { name: '分辨率', field: 'size', value: '1K, 2K, 4K', asParam: true, showInCanvas: true },
    { name: '生成数量', field: 'n', value: '1, 2, 4', asParam: true, showInCanvas: true },
  ],
  video: [
    { name: '画面比例', field: 'ratio', value: '9:16, 16:9, 1:1, 4:3, 3:4, 21:9, adaptive', asParam: true, showInCanvas: true },
    { name: '单镜头时长', field: 'duration', value: '8, 4, 5, 10, 15, 30, -1', asParam: true, showInCanvas: true },
    { name: '分辨率', field: 'resolution', value: '480p, 720p, 1080p', asParam: true, showInCanvas: true },
    { name: '生成有声视频', field: 'generate_audio', value: 'true, false', asParam: true, showInCanvas: true },
    { name: '输出格式', field: 'output_format', value: 'mp4, mov', asParam: true, showInCanvas: true },
    { name: '视频水印', field: 'watermark', value: 'false, true', asParam: true, showInCanvas: true },
    { name: '参考任务类型', field: 'omni_reference_task_type', value: 'auto, reference, edit, extend', asParam: true, showInCanvas: true },
    { name: '服务等级', field: 'service_tier', value: 'default, flex', asParam: true, showInCanvas: true },
    { name: '返回尾帧', field: 'return_last_frame', value: 'false, true', asParam: true, showInCanvas: true },
    { name: '任务有效期', field: 'execution_expires_after', value: '3600, 21600, 86400', asParam: true, showInCanvas: true },
    { name: '任务优先级', field: 'priority', value: '0, 1, 2, 3, 4, 5, 6, 7, 8, 9', asParam: true, showInCanvas: true },
    { name: '草稿模式', field: 'draft', value: 'false, true', asParam: true, showInCanvas: true },
  ],
};

interface ModelParamRow {
  name: string;
  field: string;
  value: string;
  asParam: boolean;
  showInCanvas: boolean;
}

const readModelParams = (configJson?: string): ModelParamRow[] => {
  try {
    const raw = parseProviderConfig(configJson).model_params;
    if (!Array.isArray(raw)) return [];
    return raw.map((item) => {
      const rule = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      return {
        name: String(rule.name ?? ''),
        field: String(rule.field ?? ''),
        value: String(rule.value ?? ''),
        asParam: rule.asParam === true || String(rule.asParam) === 'true',
        // 默认在画布上展示
        showInCanvas: rule.showInCanvas === undefined
          ? true
          : rule.showInCanvas === true || String(rule.showInCanvas) === 'true',
      };
    });
  } catch {
    return [];
  }
};

const withModelParams = (configJson: string | undefined, rows: ModelParamRow[]) => {
  let config: Record<string, unknown> = {};
  try {
    config = parseProviderConfig(configJson);
  } catch {
    config = {};
  }
  const cleaned = rows
    .map((row) => ({
      name: row.name.trim(),
      field: row.field.trim(),
      value: row.value.trim(),
      asParam: row.asParam,
      showInCanvas: row.showInCanvas,
    }))
    .filter((row) => row.name || row.field || row.value);
  if (cleaned.length) config.model_params = cleaned;
  else delete config.model_params;
  return JSON.stringify(config, null, 2);
};

const withConfigModel = (configJson: string | undefined, model: string) => {
  let config: Record<string, unknown> = {};
  try {
    config = parseProviderConfig(configJson);
  } catch {
    config = {};
  }
  if (model.trim()) config.model = model.trim();
  else delete config.model;
  return JSON.stringify(config, null, 2);
};

const normalizeDeepSeekEndpoint = (platform?: string, endpointUrl?: string) => {
  const normalized = endpointUrl?.trim() || '';
  if (platform?.trim().toLowerCase() === 'deepseek' && /\/chat\/completion\/?$/i.test(normalized)) {
    return normalized.replace(/\/chat\/completion\/?$/i, '/chat/completions');
  }
  return normalized;
};

const ModelsPage = () => {
  const { notify } = useAdminShell();
  const [keyword, setKeyword] = useState('');
  const [providers, setProviders] = useState<Provider[]>([]);
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<Provider | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [form, setForm] = useState<ProviderForm>(emptyForm);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [modelParamRows, setModelParamRows] = useState<ModelParamRow[]>([]);
  const [discovered, setDiscovered] = useState<string[]>([]);
  const [discovering, setDiscovering] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const data = await providerApi.getList({ page, pageSize, keyword: keyword || undefined });
      setProviders(data.list || []);
      setTotal(data.total || 0);
    } catch {
      setProviders([]);
      setTotal(0);
      notify('Provider 列表加载失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [page, pageSize]);

  const openCreate = () => {
    setEditing(null);
    setForm(emptyForm);
    setAdvancedOpen(false);
    setDiscovered([]);
    setModelParamRows([]);
    setEditorOpen(true);
  };

  const openEdit = (provider: Provider) => {
    setEditing(provider);
    setForm({ ...provider, ...readThinkingSettings(provider.configJson), apiKey: '' });
    setAdvancedOpen(false);
    setDiscovered([]);
    setModelParamRows(readModelParams(provider.configJson));
    setEditorOpen(true);
  };

  /** 用接口地址 + Key 拉取厂商模型列表，选中后填入模型标识 */
  const discoverModels = async () => {
    if (!form.endpointUrl?.trim()) {
      notify('请先填写接口地址');
      return;
    }
    if (!editing && !form.apiKey?.trim()) {
      notify('请先填写 API Key');
      return;
    }
    setDiscovering(true);
    try {
      const result = await providerApi.discoverModels({
        providerId: editing?.id,
        endpointUrl: form.endpointUrl,
        platform: form.platform,
        apiKey: form.apiKey?.trim() || undefined,
      });
      if (!result.supported) {
        setDiscovered([]);
        notify(result.message || '该厂商不支持自动获取，请手动填写模型标识');
        return;
      }
      setDiscovered(result.models.map((item: { modelKey: string }) => item.modelKey));
      notify(result.message || `已获取 ${result.models.length} 个模型`);
    } catch {
      notify('获取模型列表失败');
    } finally {
      setDiscovering(false);
    }
  };

  const applyPreset = (kind: 'image' | 'video') => {
    const existing = new Set(modelParamRows.map((row) => row.field).filter(Boolean));
    const additions = PRESET_TEMPLATES[kind].filter((row) => !existing.has(row.field));
    const next = [...modelParamRows, ...additions];
    setModelParamRows(next);
    setForm((previous) => ({ ...previous, configJson: withModelParams(previous.configJson, next) }));
  };

  const updateModelParamRow = (index: number, patch: Partial<ModelParamRow>) => {
    const next = modelParamRows.map((row, position) => (position === index ? { ...row, ...patch } : row));
    setModelParamRows(next);
    setForm((previous) => ({ ...previous, configJson: withModelParams(previous.configJson, next) }));
  };

  const addModelParamRow = () => {
    const next = [...modelParamRows, { name: '', field: '', value: '', asParam: true, showInCanvas: true }];
    setModelParamRows(next);
    setForm((previous) => ({ ...previous, configJson: withModelParams(previous.configJson, next) }));
  };

  const removeModelParamRow = (index: number) => {
    const next = modelParamRows.filter((_, position) => position !== index);
    setModelParamRows(next);
    setForm((previous) => ({ ...previous, configJson: withModelParams(previous.configJson, next) }));
  };

  const save = async () => {
    if (!form.providerName?.trim()) {
      notify('请填写 Provider 名称');
      return;
    }
    try {
      const { thinkingMode = 'default', reasoningEffort = 'default', ...payload } = form;
      let config: Record<string, unknown>;
      try {
        config = parseProviderConfig(payload.configJson);
      } catch {
        notify('扩展配置 JSON 格式不正确');
        return;
      }
      if (thinkingMode === 'default') delete config.thinking;
      else config.thinking = { type: thinkingMode };
      if (reasoningEffort === 'default') delete config.reasoning_effort;
      else config.reasoning_effort = reasoningEffort;
      payload.configJson = JSON.stringify(config, null, 2);
      payload.endpointUrl = normalizeDeepSeekEndpoint(payload.platform, payload.endpointUrl);
      if (editing && !payload.apiKey?.trim()) {
        delete payload.apiKey;
      }
      if (editing) {
        await providerApi.update(editing.id, payload);
        notify('Provider 已更新');
      } else {
        await providerApi.create(payload);
        notify('Provider 已创建');
      }
      setEditorOpen(false);
      load();
    } catch {
      notify('保存失败');
    }
  };

  const remove = async () => {
    if (!deleteId) return;
    try {
      await providerApi.delete(deleteId);
      notify('Provider 已删除');
      setDeleteId(null);
      load();
    } catch {
      notify('删除失败');
    }
  };

  const rows = useMemo(() => providers, [providers]);
  // 模型参数暂时只对图片和视频开放
  const showsModelConfig = ['image', 'vision', 'video'].includes(form.providerType || '');

  return (
    <div className="page-stack models-page">
      <PageHeader
        title="大模型管理"
        description="管理 Provider、模型路由和基础接入信息。"
        actions={
          <div className="toolbar-group">
            <input className="toolbar-input" value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="搜索 Provider / 模型 / 域名" />
            <button className="toolbar-btn" type="button" onClick={() => { setPage(1); if (page === 1) load(); }}><RefreshCcw size={16} />刷新</button>
            <button className="toolbar-btn primary" type="button" onClick={openCreate}><Plus size={16} />新增 Provider</button>
          </div>
        }
      />

      <SectionCard title="Provider 列表" description="对接 /api/admin/providers。">
        {rows.length ? (
          <>
          <div className="admin-table models-provider-table">
            <div className="table-head models-provider-grid">
              <span>名称</span><span>平台</span><span>类型</span><span>地址</span><span>Key</span><span>状态</span><span>操作</span>
            </div>
            {rows.map((provider) => (
              <div className="table-row models-provider-grid" key={provider.id}>
                <strong className="models-provider-name" title={provider.providerName || '-'}>{provider.providerName || '-'}</strong>
                <span className="models-provider-platform" title={provider.platform || '-'}>{provider.platform || '-'}</span>
                <span className="models-provider-type" title={provider.providerType || '-'}>{provider.providerType || '-'}</span>
                <span className="models-provider-endpoint" title={provider.endpointUrl || '-'}>{provider.endpointUrl || '-'}</span>
                <StatusBadge tone={provider.apiKeyConfigured ? 'blue' : 'gray'}>{provider.apiKeyConfigured ? '已配置' : '未配置'}</StatusBadge>
                <StatusBadge tone={String(provider.status) === '0' ? 'gray' : 'green'}>{String(provider.status) === '0' ? '禁用' : '启用'}</StatusBadge>
                <div className="table-actions models-provider-actions">
                  <button className="table-btn" type="button" onClick={() => openEdit(provider)}>编辑</button>
                  <button className="table-btn danger" type="button" onClick={() => setDeleteId(provider.id)}><Trash2 size={16} /></button>
                </div>
              </div>
            ))}
          </div>
          <Pagination page={page} pageSize={pageSize} total={total} onChange={setPage} onPageSizeChange={(size) => { setPage(1); setPageSize(size); }} />
          </>
        ) : (
          <EmptyState title={loading ? '加载中...' : '暂无 Provider'} description="支持新增、编辑和删除，后端返回空时会显示空态。" icon={<Bot size={22} />} />
        )}
      </SectionCard>

      <Modal
        open={editorOpen}
        title={editing ? '编辑 Provider' : '新增 Provider'}
        description="请尽量填写完整，便于后续模型路由和监控。"
        onClose={() => setEditorOpen(false)}
        footer={<><button className="modal-btn" type="button" onClick={() => setEditorOpen(false)}>取消</button><button className="modal-btn primary" type="button" onClick={save}>保存</button></>}
      >
        <div className="field-grid">
          <label className="field"><span>名称</span><input value={form.providerName || ''} onChange={(e) => setForm({ ...form, providerName: e.target.value })} /></label>
          <label className="field"><span>平台</span><input value={form.platform || ''} onChange={(e) => setForm({ ...form, platform: e.target.value })} placeholder="openai / qwen / deepseek / comfyui" /></label>
          <label className="field">
            <span>类型</span>
            <select value={form.providerType || ''} onChange={(e) => setForm({ ...form, providerType: e.target.value })}>
              <option value="">请选择类型</option>
              {PROVIDER_TYPES.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <label className="field"><span>接口地址</span><input value={form.endpointUrl || ''} onChange={(e) => setForm({ ...form, endpointUrl: e.target.value })} /></label>
          <label className="field">
            <span>模型标识</span>
            <div className="models-model-input">
              <input
                value={readConfigModel(form.configJson)}
                onChange={(e) => setForm({ ...form, configJson: withConfigModel(form.configJson, e.target.value) })}
                placeholder="deepseek-v4-pro / FunAudioLLM/SenseVoiceSmall / doubao-seedance-1-0-pro-250528"
              />
              <button className="table-btn" type="button" onClick={discoverModels} disabled={discovering}>
                {discovering ? '获取中…' : '获取列表'}
              </button>
            </div>
            {discovered.length ? (
              <select
                value={readConfigModel(form.configJson)}
                onChange={(e) => setForm({ ...form, configJson: withConfigModel(form.configJson, e.target.value) })}
              >
                <option value="">从厂商列表选择（{discovered.length} 个）</option>
                {discovered.map((model) => (
                  <option key={model} value={model}>{model}</option>
                ))}
              </select>
            ) : null}
          </label>
          <label className="field"><span>API Key</span><input type="password" value={form.apiKey || ''} onChange={(e) => setForm({ ...form, apiKey: e.target.value })} placeholder={editing?.apiKeyConfigured ? '留空则不更新现有 Key' : '请输入 Provider API Key'} /></label>
          <label className="field"><span>优先级</span><input type="number" value={form.priority ?? ''} onChange={(e) => setForm({ ...form, priority: optionalNumberFromInput(e.target.value) })} /></label>
          <label className="field"><span>状态</span><input type="number" value={form.status ?? ''} onChange={(e) => setForm({ ...form, status: optionalNumberFromInput(e.target.value) })} placeholder="1 / 0" /></label>
          <label className="field"><span>思考模式</span><select value={form.thinkingMode || 'default'} onChange={(e) => setForm({ ...form, thinkingMode: e.target.value as ThinkingMode })}><option value="default">跟随模型默认</option><option value="enabled">开启深度思考</option><option value="disabled">关闭深度思考</option></select></label>
          <label className="field"><span>思考强度</span><select value={form.reasoningEffort || 'default'} onChange={(e) => setForm({ ...form, reasoningEffort: e.target.value as ReasoningEffort })}><option value="default">默认</option><option value="high">High</option><option value="max">Max</option></select></label>
        </div>
        {showsModelConfig ? (
          <div className="models-params">
            <div className="models-params-head">
              模型参数：输入值可写多个候选值（逗号分隔），画布会渲染成下拉；勾选“作为参数”时以「参数字段: 输入值」下发，
              否则以「字段名称 输入值」写进提示词；“显示在画布”控制该行是否出现在画布的参数面板
            </div>
            <div className="models-param-table">
              <div className="models-param-head">
                <span>字段名称</span>
                <span>参数字段</span>
                <span>输入值</span>
                <span>作为参数</span>
                <span>显示在画布</span>
                <span />
              </div>
              {modelParamRows.map((row, index) => (
                <div className="models-param-row" key={index}>
                  <input
                    value={row.name}
                    placeholder="画面比例"
                    onChange={(e) => updateModelParamRow(index, { name: e.target.value })}
                  />
                  <input
                    value={row.field}
                    list="param-field-suggestions"
                    placeholder="aspect_ratio"
                    onChange={(e) => updateModelParamRow(index, { field: e.target.value })}
                  />
                  <input
                    value={row.value}
                    placeholder="16:9, 9:16"
                    onChange={(e) => updateModelParamRow(index, { value: e.target.value })}
                  />
                  <select
                    value={row.asParam ? 'yes' : 'no'}
                    onChange={(e) => updateModelParamRow(index, { asParam: e.target.value === 'yes' })}
                  >
                    <option value="yes">是</option>
                    <option value="no">否</option>
                  </select>
                  <select
                    value={row.showInCanvas ? 'yes' : 'no'}
                    onChange={(e) => updateModelParamRow(index, { showInCanvas: e.target.value === 'yes' })}
                  >
                    <option value="yes">是</option>
                    <option value="no">否</option>
                  </select>
                  <button className="table-btn danger" type="button" onClick={() => removeModelParamRow(index)}>删除</button>
                </div>
              ))}
            </div>
            <div className="models-preset-actions">
              <button className="table-btn" type="button" onClick={addModelParamRow}>+ 添加参数</button>
              <button className="table-btn" type="button" onClick={() => applyPreset('image')}>填入图片预模板</button>
              <button className="table-btn" type="button" onClick={() => applyPreset('video')}>填入 Seedance 视频模板</button>
            </div>
            <datalist id="param-field-suggestions">
              {FIELD_SUGGESTIONS.map((item) => <option key={item} value={item} />)}
            </datalist>
          </div>
        ) : null}



        <div className="models-advanced">
          <button className="models-advanced-toggle" type="button" onClick={() => setAdvancedOpen((value) => !value)}>
            {advancedOpen ? '收起高级配置' : '高级配置（其余扩展字段）'}
          </button>
          {advancedOpen ? (
            <label className="field">
              <span>扩展配置 JSON</span>
              <textarea value={form.configJson || ''} onChange={(e) => {
                const configJson = e.target.value;
                try {
                  setForm({ ...form, configJson, ...thinkingSettingsFromConfig(parseProviderConfig(configJson)) });
                } catch {
                  setForm({ ...form, configJson });
                }
              }} />
            </label>
          ) : null}
        </div>
      </Modal>

      <Modal
        open={Boolean(deleteId)}
        title="删除 Provider"
        description="确认删除该 Provider？"
        onClose={() => setDeleteId(null)}
        footer={<><button className="modal-btn" type="button" onClick={() => setDeleteId(null)}>取消</button><button className="modal-btn danger" type="button" onClick={remove}>删除</button></>}
      >
        <EmptyState title="危险操作" description="删除后模型路由可能失效，请确认已切换到备用 Provider。" icon={<Trash2 size={22} />} />
      </Modal>
    </div>
  );
};

export default ModelsPage;
