import { useCallback, useEffect, useState } from 'react';
import { Button, ConfigProvider, Input, Modal, Tabs, theme, message } from 'antd';
import CanvasIcon from './CanvasIcon';
import { workflowApi } from '../../../api/workflow';
import { fileApi, assetApi } from '../../../api/asset';
import { useWorkflowStore } from '../../../stores/workflowStore';
import type { Asset } from '../../../types/asset';
import type { WorkflowModelOption } from '../../../types/workflow';
import './new-asset-dialog.css';

interface NewAssetDialogProps {
  open: boolean;
  kind: 'character' | 'scene' | 'prop';
  projectId?: string;
  scriptId?: string;
  title: string;
  onClose: () => void;
  onCreated: (assetId?: string) => void;
}

const NewAssetDialog = ({ open, kind, title, projectId, scriptId, onClose, onCreated }: NewAssetDialogProps) => {
  const [tab, setTab] = useState('ai');
  const [prompt, setPrompt] = useState('');
  const [models, setModels] = useState<WorkflowModelOption[]>([]);
  const [model, setModel] = useState('');
  const [library, setLibrary] = useState<Asset[]>([]);
  const [busy, setBusy] = useState(false);
  const [quality, setQuality] = useState('标准画质');
  const [resolution, setResolution] = useState('2K');
  const [aspectRatio, setAspectRatio] = useState('2:1');

  const loadLibrary = useCallback(() => {
    assetApi.list({ page: 1, pageSize: 30, projectId })
      .then((result) => setLibrary((result.list || []).filter((item) => (item.mimeType || '').startsWith('image') || Boolean(item.previewUrl))))
      .catch(() => setLibrary([]));
  }, [projectId]);

  useEffect(() => {
    if (!open) return;
    workflowApi.getModels()
      .then((list) => {
        const images = (list || []).filter((item) => ['image', 'vision'].includes(item.providerType));
        setModels(images);
        setModel((current) => current || images[0]?.model || '');
      })
      .catch(() => setModels([]));
    loadLibrary();
  }, [open, loadLibrary]);

  // 参数候选值优先取后台为这个模型配置的 params / modelParams
  const selectedModel = models.find((item) => item.model === model);
  const optionList = (key: string, field: string, fallback: string[]) => {
    const fromParams = selectedModel?.params?.[key];
    if (Array.isArray(fromParams) && fromParams.length) return fromParams.map(String);
    const row = (selectedModel?.modelParams || []).find((item) => String(item.field) === field);
    const raw = row?.value;
    if (typeof raw === 'string' && raw.includes(',')) {
      const list = raw.split(/[,，]/).map((item) => item.trim()).filter(Boolean);
      if (list.length) return list;
    }
    return fallback;
  };
  const qualityOptions = optionList('quality', 'quality', ['标准画质', '高画质']);
  const resolutionOptions = optionList('resolution', 'size', ['1K', '2K', '4K']);
  const ratioOptions = optionList('aspectRatio', 'aspect_ratio', ['1:1', '2:1', '16:9', '9:16', '3:4']);

  useEffect(() => {
    if (!qualityOptions.includes(quality)) setQuality(qualityOptions[0]);
    if (!resolutionOptions.includes(resolution)) setResolution(resolutionOptions[0]);
    if (!ratioOptions.includes(aspectRatio)) setAspectRatio(ratioOptions[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);

  const saveAsset = async (url: string, name: string) => {
    await assetApi.create({
      name,
      type: kind,
      projectId,
      previewUrl: url,
      metadataJson: JSON.stringify({ scriptIds: scriptId ? [scriptId] : [] }),
    } as unknown as Parameters<typeof assetApi.create>[0]);
    loadLibrary();
    onCreated();
    setTab('library');
    message.success('已生成并加入资产库');
    onClose();
  };

  const createNode = async () => {
    if (!prompt.trim() || busy) return;
    setBusy(true);
    const store = useWorkflowStore.getState();
    const nodeId = store.addNode('image', { x: 320, y: 200 });
    useWorkflowStore.getState().updateNodeData(nodeId, {
      title: `${title}·${prompt.slice(0, 8)}`,
      prompt,
      model,
      assetRole: kind,
      quality,
      resolution,
      aspectRatio,
    });
    useWorkflowStore.getState().requestRun(nodeId);
    try {
      // 等图片节点产出结果，再把结果落成资产
      for (let round = 0; round < 60; round += 1) {
        await new Promise((resolve) => { window.setTimeout(resolve, 3000); });
        const node = useWorkflowStore.getState().nodes.find((item) => item.id === nodeId);
        const url = String(node?.data.outputUrl || node?.data.assetUrl || '');
        if (url) {
          await saveAsset(url, prompt.slice(0, 20));
          return;
        }
        if (node?.data.status === 'failed') {
          message.error('生成失败，请检查模型配置');
          return;
        }
      }
      message.warning('生成超时，稍后可在画布上手动引用该图');
    } catch (error) {
      message.error(`生成失败：${error instanceof Error ? error.message : '未知错误'}`);
    } finally {
      setBusy(false);
    }
  };

  const upload = async (file: File) => {
    setBusy(true);
    try {
      const uploaded = await fileApi.upload(file) as unknown as { url?: string; objectKey?: string };
      const url = uploaded?.url || '';
      let createdId = '';
      if (url) {
        try {
          const created = await assetApi.create({
            name: file.name.replace(/\.[^.]+$/, ''),
            type: kind,
            projectId,
            previewUrl: url,
          } as unknown as Parameters<typeof assetApi.create>[0]);
          createdId = String(created?.id || '');
        } catch {
          // 建资产失败也要让用户先看到图，避免"传了没反应"
          setLibrary((prev) => [{
            id: `local-${Date.now()}`,
            name: file.name.replace(/\.[^.]+$/, ''),
            type: kind,
            previewUrl: url,
          } as Asset, ...prev]);
        }
      }
      if (createdId) loadLibrary();
      onCreated(createdId || undefined);
      setTab('library');
      message.success('已上传并加入资产库');
    } catch {
      message.error('上传失败，请重试');
    } finally {
      setBusy(false);
    }
  };

  const pickCanvas = async (url: string, name: string) => {
    setBusy(true);
    try {
      const created = await assetApi.create({
        name,
        type: kind,
        projectId,
        previewUrl: url,
        metadataJson: JSON.stringify({ scriptIds: scriptId ? [scriptId] : [] }),
      } as unknown as Parameters<typeof assetApi.create>[0]);
      loadLibrary();
      onCreated(String(created?.id || '') || undefined);
    } finally {
      setBusy(false);
      onClose();
    }
  };

  const canvasImages = useWorkflowStore.getState().nodes
    .filter((node) => node.data.outputUrl || node.data.assetUrl)
    .slice(0, 24);

  return (
    <ConfigProvider theme={{ algorithm: theme.darkAlgorithm, token: { colorBgElevated: '#1c1c1c', colorText: '#e2e2e2', colorBorder: '#3a3a3a', colorTextHeading: '#e8e8e8' } }}>
    <Modal
      open={open}
      title={title}
      footer={null}
      width={980}
      zIndex={2000}
      onCancel={onClose}
      destroyOnHidden
      className="new-asset-dialog"
      styles={{ content: { background: '#1c1c1c' }, header: { background: '#1c1c1c' }, body: { background: '#1c1c1c' } }}
    >
      <Tabs
        activeKey={tab}
        onChange={setTab}
        items={[
          {
            key: 'ai',
            label: 'AI 生成',
            children: (
              <div className="new-asset-ai">
                <Input.TextArea
                  value={prompt}
                  onChange={(event) => setPrompt(event.target.value)}
                  placeholder="开始你的设计，描述这个角色的外观、服饰与气质"
                  autoSize={{ minRows: 6, maxRows: 12 }}
                />
                <div className="new-asset-bar">
                  <select value={model} onChange={(event) => setModel(event.target.value)}>
                    {models.map((item) => <option key={item.model} value={item.model}>{item.model}</option>)}
                  </select>
                  <select value={quality} onChange={(event) => setQuality(event.target.value)}>
                    {qualityOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                  <select value={resolution} onChange={(event) => setResolution(event.target.value)}>
                    {resolutionOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                  <select value={aspectRatio} onChange={(event) => setAspectRatio(event.target.value)}>
                    {ratioOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                  </select>
                  <span className="new-asset-cost"><CanvasIcon name="ThunderboltOutlined" /> 18</span>
                  <Button type="primary" loading={busy} onClick={() => { void createNode(); }} disabled={!prompt.trim()}>确认生成</Button>
                </div>
              </div>
            ),
          },
          {
            key: 'canvas',
            label: '从当前画布选择',
            children: (
              <div className="new-asset-grid">
                {canvasImages.map((node) => (
                  <button
                    type="button"
                    key={node.id}
                    onClick={() => {
                      const url = String(node.data.outputUrl || node.data.assetUrl || '');
                      if (url) void pickCanvas(url, String(node.data.title || '画布素材'));
                    }}
                  >
                    <img src={String(node.data.outputUrl || node.data.assetUrl)} alt={node.data.title} />
                    <small>{node.data.title}</small>
                  </button>
                ))}
                {!canvasImages.length ? <p>画布上还没有可选的图片</p> : null}
              </div>
            ),
          },
          {
            key: 'upload',
            label: '本地上传',
            children: (
              <label className="new-asset-upload">
                <input type="file" accept="image/*" hidden onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void upload(file);
                }} />
                <CanvasIcon name="UploadOutlined" />
                <span>{busy ? '上传中…' : '点击选择本地图片'}</span>
              </label>
            ),
          },
          {
            key: 'library',
            label: '个人资产库',
            children: (
              <div className="new-asset-grid">
                {library.map((asset) => (
                  <button
                    type="button"
                    key={asset.id}
                    onClick={() => {
                      void (async () => {
                        try {
                          let meta: Record<string, unknown> = {};
                          try { meta = asset.metadataJson ? JSON.parse(asset.metadataJson) : {}; } catch { meta = {}; }
                          const linked = Array.isArray(meta.scriptIds)
                            ? (meta.scriptIds as string[]).map(String)
                            : meta.scriptId ? [String(meta.scriptId)] : [];
                          if (scriptId && !linked.includes(String(scriptId))) {
                            await assetApi.update(asset.id, {
                              name: asset.name,
                              type: kind,
                              projectId,
                              previewUrl: asset.previewUrl,
                              metadataJson: JSON.stringify({ ...meta, scriptId: undefined, scriptIds: [...linked, String(scriptId)] }),
                            } as unknown as Parameters<typeof assetApi.update>[1]);
                          }
                          onCreated(asset.id);
                        } catch {
                          message.error('选择失败');
                        } finally {
                          onClose();
                        }
                      })();
                    }}
                  >
                    {asset.previewUrl ? <img src={asset.previewUrl} alt={asset.name} /> : <span />}
                    <small>{asset.name}</small>
                  </button>
                ))}
                {!library.length ? <p>资产库是空的</p> : null}
              </div>
            ),
          },
        ]}
      />
    </Modal>
    </ConfigProvider>
  );
};

export default NewAssetDialog;
