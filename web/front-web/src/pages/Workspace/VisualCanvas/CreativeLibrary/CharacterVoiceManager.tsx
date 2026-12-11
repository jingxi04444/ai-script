import { useEffect, useMemo, useState } from 'react';
import { fileApi } from '../../../../api/asset';
import { ttsApi, type VoiceProviderCatalog } from '../../../../api/tts';
import type { CreativeResource, VoiceProfile } from '../../../../types/creativeResource';

interface CharacterVoiceManagerProps {
  detail: CreativeResource;
  onVoiceChanged?: (profile: VoiceProfile) => void;
}

type VoiceAction = 'clone' | 'design';

const profileFromDetail = (detail: CreativeResource): VoiceProfile | null => {
  const direct = detail.voiceProfile;
  if (direct?.speakerId) return direct;
  const nested = detail.config?.voiceProfile;
  if (!nested || typeof nested !== 'object' || Array.isArray(nested)) return null;
  const value = nested as Record<string, unknown>;
  const speakerId = String(value.speakerId || detail.config?.voice || '');
  if (!speakerId) return null;
  return {
    providerId: String(value.providerId || ''),
    provider: value.provider == null ? undefined : String(value.provider),
    resourceId: String(value.resourceId || ''),
    speakerId,
    displayName: String(value.displayName || speakerId),
    model: value.model == null ? undefined : String(value.model),
    status: value.status === 'training' || value.status === 'failed' ? value.status : 'ready',
    origin: value.origin === 'clone' || value.origin === 'design' ? value.origin : 'preset',
  };
};

const statusText = (status?: VoiceProfile['status']) => (
  status === 'training' ? '训练中' : status === 'failed' ? '失败' : status === 'ready' ? '可用' : ''
);

export default function CharacterVoiceManager({ detail, onVoiceChanged }: CharacterVoiceManagerProps) {
  const [catalogs, setCatalogs] = useState<VoiceProviderCatalog[]>([]);
  const [profile, setProfile] = useState<VoiceProfile | null>(() => profileFromDetail(detail));
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error' | 'muted'; text: string } | null>(null);
  const [action, setAction] = useState<VoiceAction | null>(null);
  const [providerId, setProviderId] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [speakerId, setSpeakerId] = useState('');
  const [sampleText, setSampleText] = useState('');
  const [textPrompt, setTextPrompt] = useState('');
  const [demoText, setDemoText] = useState(`你好，我是${detail.name}。`);
  const [audioFile, setAudioFile] = useState<File | null>(null);

  useEffect(() => {
    setProfile(profileFromDetail(detail));
    setFeedback(null);
  }, [detail]);

  useEffect(() => {
    let active = true;
    void ttsApi.voices().then((items) => {
      if (!active) return;
      setCatalogs(items || []);
      setProviderId((current) => current || profile?.providerId || items?.[0]?.providerId || '');
    }).catch(() => {
      if (active) setFeedback({ tone: 'error', text: '音色服务加载失败，请检查 TTS Provider 配置' });
    });
    return () => { active = false; };
  }, [profile?.providerId]);

  const selectedCatalog = catalogs.find((item) => item.providerId === profile?.providerId);
  const selectedValue = profile ? `${profile.providerId}:${profile.speakerId}` : '';
  const availableVoices = useMemo(() => catalogs.flatMap((catalog) => catalog.voices.map((voice) => ({
    ...voice,
    providerId: catalog.providerId,
    providerName: catalog.providerName,
    resourceId: catalog.resourceId,
    model: catalog.model,
    platform: catalog.platform,
  }))), [catalogs]);
  const actionProvider = catalogs.find((item) => item.providerId === providerId && (
    action === 'clone' ? item.supportsClone : item.supportsDesign
  )) || catalogs.find((item) => action === 'clone' ? item.supportsClone : item.supportsDesign);

  const saveProfile = async (nextProfile: VoiceProfile) => {
    const saved = await ttsApi.saveCharacterVoice(detail.id, nextProfile);
    setProfile(saved);
    onVoiceChanged?.(saved);
    setFeedback({ tone: 'success', text: '角色音色已保存' });
  };

  const chooseVoice = async (value: string) => {
    const [nextProviderId, ...speakerParts] = value.split(':');
    const nextSpeakerId = speakerParts.join(':');
    const catalog = catalogs.find((item) => item.providerId === nextProviderId);
    const voice = catalog?.voices.find((item) => item.speakerId === nextSpeakerId);
    if (!catalog || !voice) return;
    setBusy(true);
    setFeedback(null);
    try {
      await saveProfile({
        providerId: catalog.providerId,
        provider: catalog.platform,
        resourceId: catalog.resourceId,
        speakerId: voice.speakerId,
        displayName: voice.displayName,
        model: catalog.model,
        status: 'ready',
        origin: 'preset',
      });
    } catch {
      setFeedback({ tone: 'error', text: '音色保存失败，请重试' });
    } finally {
      setBusy(false);
    }
  };

  const preview = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      const result = await ttsApi.previewCharacterVoice(detail.id, `你好，我是${detail.name}。`);
      if (result.assetUrl) {
        const audio = new Audio(result.assetUrl);
        await audio.play();
      }
    } catch {
      setFeedback({ tone: 'error', text: '试听失败，请检查音色状态与 TTS Provider' });
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    setBusy(true);
    try {
      const refreshed = await ttsApi.refreshCharacterVoice(detail.id);
      setProfile(refreshed);
      onVoiceChanged?.(refreshed);
      setFeedback({
        tone: refreshed.status === 'failed' ? 'error' : refreshed.status === 'training' ? 'muted' : 'success',
        text: refreshed.status === 'training' ? '音色仍在训练中，请稍后刷新' : refreshed.status === 'failed' ? '音色训练失败' : '音色已经可用',
      });
    } catch {
      setFeedback({ tone: 'error', text: '状态刷新失败，请重试' });
    } finally {
      setBusy(false);
    }
  };

  const startAction = (nextAction: VoiceAction) => {
    const supported = catalogs.find((item) => nextAction === 'clone' ? item.supportsClone : item.supportsDesign);
    if (!supported) {
      setFeedback({ tone: 'error', text: '当前没有支持火山音色能力的 TTS Provider' });
      return;
    }
    setAction(nextAction);
    setProviderId(supported.providerId);
    setDisplayName(nextAction === 'clone' ? `${detail.name} · 复刻音色` : `${detail.name} · 设计音色`);
    setSpeakerId('');
    setSampleText('');
    setTextPrompt('');
    setDemoText(`你好，我是${detail.name}。`);
    setAudioFile(null);
    setFeedback(null);
  };

  const submitAction = async () => {
    if (!action || !actionProvider || busy) return;
    if (action === 'clone' && !audioFile) {
      setFeedback({ tone: 'error', text: '请选择用于复刻的音频样本' });
      return;
    }
    if (action === 'design' && !textPrompt.trim()) {
      setFeedback({ tone: 'error', text: '请填写音色描述' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      let result: VoiceProfile;
      if (action === 'clone') {
        const upload = await fileApi.upload(audioFile as File, 'voices');
        result = await ttsApi.cloneCharacterVoice(detail.id, {
          providerId: actionProvider.providerId,
          objectKey: upload.objectKey,
          sampleText: sampleText.trim() || undefined,
          demoText: demoText.trim() || undefined,
          displayName: displayName.trim() || `${detail.name} · 复刻音色`,
          speakerId: speakerId.trim() || undefined,
          language: 0,
        });
      } else {
        result = await ttsApi.designCharacterVoice(detail.id, {
          providerId: actionProvider.providerId,
          textPrompt: textPrompt.trim(),
          text: demoText.trim() || `你好，我是${detail.name}。`,
          displayName: displayName.trim() || `${detail.name} · 设计音色`,
          speakerId: speakerId.trim() || undefined,
          language: 0,
        });
      }
      setProfile(result);
      onVoiceChanged?.(result);
      setAction(null);
      setFeedback({
        tone: result.status === 'failed' ? 'error' : result.status === 'training' ? 'muted' : 'success',
        text: result.status === 'training' ? '音色已提交训练，完成后请刷新状态' : result.status === 'failed' ? '音色生成失败' : '专属音色已经可用',
      });
    } catch {
      setFeedback({ tone: 'error', text: action === 'clone' ? '声音复刻失败，请检查样本和 Provider 配置' : '音色设计失败，请检查描述和 Provider 配置' });
    } finally {
      setBusy(false);
    }
  };

  return <>
    <div className="character-voice-block character-voice-manager">
      <span className="character-voice-label">音色</span>
      <span className="character-voice-control">
        <select
          className="character-voice-select"
          aria-label="角色音色"
          value={selectedValue}
          disabled={busy || (!availableVoices.length && !profile)}
          onChange={(event) => { void chooseVoice(event.target.value); }}
        >
          <option value="">{availableVoices.length ? '选择音色' : '请先在后台配置 TTS Provider'}</option>
          {catalogs.map((catalog) => (
            <optgroup key={catalog.providerId} label={catalog.providerName}>
              {catalog.voices.map((voice) => (
                <option key={`${catalog.providerId}:${voice.speakerId}`} value={`${catalog.providerId}:${voice.speakerId}`}>
                  {voice.displayName}{voice.meta ? `（${voice.meta}）` : ''}
                </option>
              ))}
            </optgroup>
          ))}
          {profile && !selectedCatalog?.voices.some((voice) => voice.speakerId === profile.speakerId) ? (
            <option value={selectedValue}>{profile.displayName}（{profile.origin === 'design' ? '设计音色' : profile.origin === 'clone' ? '复刻音色' : '当前音色'}）</option>
          ) : null}
        </select>
        <button type="button" className="character-voice-preview" aria-label="试听当前音色" disabled={busy || !profile} onClick={() => { void preview(); }}>▶</button>
      </span>
      <small className={`character-voice-state${profile?.status === 'ready' ? ' is-saved' : profile?.status === 'failed' ? ' is-error' : ''}`}>
        {profile ? statusText(profile.status) : ''}
      </small>
    </div>
    <div className="character-voice-actions" aria-label="音色管理">
      <button type="button" onClick={() => startAction('clone')} disabled={busy}>复刻音色</button>
      <button type="button" onClick={() => startAction('design')} disabled={busy}>设计音色</button>
      {profile && profile.origin !== 'preset' ? <button type="button" onClick={() => { void refresh(); }} disabled={busy}>刷新状态</button> : null}
      {profile ? <button type="button" className="is-subtle" onClick={() => { void preview(); }} disabled={busy}>试听台词</button> : null}
    </div>
    {feedback ? <p className={`character-voice-feedback is-${feedback.tone}`}>{feedback.text}</p> : null}

    {action ? <div className="character-voice-dialog-backdrop" onMouseDown={(event) => {
      if (event.target === event.currentTarget && !busy) setAction(null);
    }}>
      <section className="character-voice-dialog" role="dialog" aria-modal="true" aria-label={action === 'clone' ? '复刻角色音色' : '设计角色音色'}>
        <header>
          <div><small>{action === 'clone' ? 'VOICE CLONE' : 'VOICE DESIGN'}</small><h4>{action === 'clone' ? '复刻角色音色' : '设计角色音色'}</h4></div>
          <button type="button" aria-label="关闭音色面板" disabled={busy} onClick={() => setAction(null)}>×</button>
        </header>
        <label>
          <span>TTS Provider</span>
          <select value={providerId} onChange={(event) => setProviderId(event.target.value)}>
            {catalogs.filter((item) => action === 'clone' ? item.supportsClone : item.supportsDesign).map((item) => (
              <option key={item.providerId} value={item.providerId}>{item.providerName} · {item.model || item.platform}</option>
            ))}
          </select>
        </label>
        <label>
          <span>音色名称</span>
          <input value={displayName} onChange={(event) => setDisplayName(event.target.value)} placeholder="例如：品牌女主音色" />
        </label>
        {action === 'clone' ? <>
          <label>
            <span>音频样本</span>
            <input type="file" accept="audio/*,.wav,.mp3,.m4a,.aac,.ogg" onChange={(event) => setAudioFile(event.target.files?.[0] || null)} />
          </label>
          <label>
            <span>样本台词（可选，能提高复刻准确度）</span>
            <textarea value={sampleText} onChange={(event) => setSampleText(event.target.value)} placeholder="填写样本音频中实际说出的文字" />
          </label>
        </> : <label>
          <span>音色描述</span>
          <textarea value={textPrompt} onChange={(event) => setTextPrompt(event.target.value)} placeholder="例如：25 岁女性，声音清透，语速中等偏快，表达自信克制" />
        </label>}
        <label>
          <span>试听台词</span>
          <textarea value={demoText} onChange={(event) => setDemoText(event.target.value)} />
        </label>
        <label>
          <span>音色代号（可选）</span>
          <input value={speakerId} onChange={(event) => setSpeakerId(event.target.value)} placeholder="留空由系统生成，通常以 S_ 开头" />
        </label>
        <footer>
          <button type="button" disabled={busy} onClick={() => setAction(null)}>取消</button>
          <button type="button" className="is-primary" disabled={busy} onClick={() => { void submitAction(); }}>{busy ? '处理中…' : action === 'clone' ? '开始复刻' : '生成音色'}</button>
        </footer>
      </section>
    </div> : null}
  </>;
}
