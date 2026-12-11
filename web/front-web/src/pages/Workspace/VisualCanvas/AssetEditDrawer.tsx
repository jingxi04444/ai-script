import { useEffect, useState } from 'react';
import api from '../../../api/request';

/** Edge-TTS 中文音色（开源 edge-tts 的 voice id），试听用浏览器语音合成 */
const VOICES = [
  { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓', gender: '女', style: '温柔' },
  { id: 'zh-CN-XiaoyiNeural', name: '晓伊', gender: '女', style: '活泼' },
  { id: 'zh-CN-YunxiNeural', name: '云希', gender: '男', style: '年轻' },
  { id: 'zh-CN-YunjianNeural', name: '云健', gender: '男', style: '浑厚' },
  { id: 'zh-CN-YunyangNeural', name: '云扬', gender: '男', style: '播音' },
  { id: 'zh-CN-liaoning-XiaobeiNeural', name: '晓北', gender: '女', style: '东北' },
  { id: 'zh-CN-shaanxi-XiaoniNeural', name: '晓妮', gender: '女', style: '陕西' },
];

const speak = async (voiceId: string, text: string) => {
  try {
    const blob = await api.post('/tts/preview', { voice: voiceId, text }, { responseType: 'blob' }) as unknown as Blob;
    if (!blob || blob.size === 0) return;
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.onended = () => URL.revokeObjectURL(url);
    await audio.play();
  } catch {
    // 后端不可用时退回浏览器自带语音
    if (!('speechSynthesis' in window)) return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'zh-CN';
    window.speechSynthesis.speak(utterance);
  }
};
import { Button, ConfigProvider, Drawer, Input, theme } from 'antd';
import { assetApi } from '../../../api/asset';
import type { Asset } from '../../../types/asset';

interface AssetEditDrawerProps {
  asset: Asset | null;
  projectId?: string;
  onClose: () => void;
  onSaved: () => void;
}

const AssetEditDrawer = ({ asset, projectId, onClose, onSaved }: AssetEditDrawerProps) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [voice, setVoice] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!asset) return;
    setName(asset.name || '');
    let meta: Record<string, unknown> = {};
    try { meta = asset.metadataJson ? JSON.parse(asset.metadataJson) : {}; } catch { meta = {}; }
    setDescription(String(meta.description || ''));
  }, [asset]);

  const save = async () => {
    if (!asset || !name.trim()) return;
    setSaving(true);
    try {
      let meta: Record<string, unknown> = {};
      try { meta = asset.metadataJson ? JSON.parse(asset.metadataJson) : {}; } catch { meta = {}; }
      await assetApi.update(asset.id, {
        name: name.trim(),
        type: asset.type,
        projectId,
        previewUrl: asset.previewUrl,
        metadataJson: JSON.stringify({ ...meta, description, voice }),
      } as unknown as Parameters<typeof assetApi.update>[1]);
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <ConfigProvider theme={{ algorithm: theme.darkAlgorithm, token: { colorBgElevated: '#1c1c1c', colorText: '#e2e2e2', colorBorder: '#3a3a3a' } }}>
      <Drawer
        open={Boolean(asset)}
        title={asset ? '编辑角色' : ''}
        width={560}
        onClose={onClose}
        zIndex={2100}
        className="asset-edit-drawer"
        styles={{ content: { background: '#1c1c1c' }, header: { background: '#1c1c1c', borderBottom: '1px solid #2c2c2c' }, body: { background: '#1c1c1c' } }}
      >
        <div className="asset-edit-field">
          <span>角色形象</span>
          <div className="asset-edit-image">
            {asset?.previewUrl ? <img src={asset.previewUrl} alt={asset.name} /> : <span>生成或上传角色图</span>}
          </div>
        </div>
        <label className="asset-edit-field">
          <span>角色名称</span>
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="角色名称" />
        </label>
        <label className="asset-edit-field">
          <span>角色描述</span>
          <Input.TextArea value={description} onChange={(event) => setDescription(event.target.value)} placeholder="角色描述" autoSize={{ minRows: 8, maxRows: 16 }} />
        </label>
        <div className="asset-edit-field">
          <span>角色音色</span>
          <div className="asset-voice-list">
            {VOICES.map((item) => (
              <label key={item.id} className={`asset-voice-row${voice === item.id ? ' is-active' : ''}`}>
                <input
                  type="radio"
                  name="asset-voice"
                  checked={voice === item.id}
                  onChange={() => setVoice(item.id)}
                />
                <span className="asset-voice-name">{item.name}</span>
                <small>{item.gender} · {item.style}</small>
                <button type="button" onClick={(event) => { event.preventDefault(); void speak(item.id, `你好，我是${item.name}。`); }}>试听</button>
              </label>
            ))}
          </div>
        </div>
        <Button type="primary" block loading={saving} onClick={() => { void save(); }}>保存</Button>
      </Drawer>
    </ConfigProvider>
  );
};

export default AssetEditDrawer;
