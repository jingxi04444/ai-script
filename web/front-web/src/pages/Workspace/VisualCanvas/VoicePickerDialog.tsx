import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ttsApi, type VoiceOption, type VoiceProviderCatalog } from '../../../api/tts';
import type { VoiceProfile } from '../../../types/creativeResource';
import CanvasIcon from './CanvasIcon';
import './voice-picker-dialog.css';

interface VoiceChoice extends VoiceOption {
  key: string;
  providerId: string;
  providerName: string;
  platform?: string;
  resourceId: string;
  model?: string;
}

interface VoicePickerDialogProps {
  catalogs: VoiceProviderCatalog[];
  selectedProfile?: VoiceProfile;
  sampleText?: string;
  onConfirm: (profile: VoiceProfile) => void;
  onClose: () => void;
}

const profileFromChoice = (choice: VoiceChoice): VoiceProfile => ({
  providerId: choice.providerId,
  provider: choice.platform,
  resourceId: choice.resourceId,
  speakerId: choice.speakerId,
  displayName: choice.displayName,
  model: choice.model,
  status: 'ready',
  origin: 'preset',
});

const choiceKey = (providerId?: string, speakerId?: string) => (
  providerId && speakerId ? `${providerId}:${speakerId}` : ''
);

export default function VoicePickerDialog({
  catalogs,
  selectedProfile,
  sampleText,
  onConfirm,
  onClose,
}: VoicePickerDialogProps) {
  const choices = useMemo(() => catalogs.flatMap((catalog) => catalog.voices.map((voice) => ({
    ...voice,
    key: choiceKey(catalog.providerId, voice.speakerId),
    providerId: catalog.providerId,
    providerName: catalog.providerName,
    platform: catalog.platform,
    resourceId: catalog.resourceId,
    model: catalog.model,
  }))), [catalogs]);
  const initialKey = choiceKey(selectedProfile?.providerId, selectedProfile?.speakerId);
  const [draftKey, setDraftKey] = useState(initialKey || choices[0]?.key || '');
  const [query, setQuery] = useState('');
  const [previewingKey, setPreviewingKey] = useState('');
  const [playing, setPlaying] = useState(false);
  const [feedback, setFeedback] = useState('');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const previewCacheRef = useRef<Record<string, string>>({});
  const selectedVoice = choices.find((choice) => choice.key === draftKey);
  const filteredChoices = choices.filter((choice) => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return true;
    return [choice.displayName, choice.meta, choice.providerName]
      .some((value) => String(value || '').toLowerCase().includes(keyword));
  });
  const previewText = (sampleText || '').trim().slice(0, 48) || '你好，这是当前音色的试听效果。';

  useEffect(() => {
    setDraftKey(initialKey || choices[0]?.key || '');
  }, [choices, initialKey]);

  useEffect(() => () => {
    audioRef.current?.pause();
  }, []);

  useEffect(() => {
    audioRef.current?.pause();
    setPlaying(false);
    setFeedback('');
  }, [draftKey]);

  const preview = async () => {
    if (!selectedVoice || previewingKey) return;
    if (audioRef.current && !audioRef.current.paused) {
      audioRef.current.pause();
      setPlaying(false);
      return;
    }
    setPreviewingKey(selectedVoice.key);
    setFeedback('');
    try {
      let url = previewCacheRef.current[selectedVoice.key];
      if (!url) {
        const result = await ttsApi.previewVoice(profileFromChoice(selectedVoice), previewText);
        if (!result.assetUrl) throw new Error('empty preview');
        url = result.assetUrl;
        previewCacheRef.current[selectedVoice.key] = url;
      }
      const audio = new Audio(url);
      audioRef.current?.pause();
      audioRef.current = audio;
      audio.addEventListener('play', () => setPlaying(true));
      audio.addEventListener('pause', () => setPlaying(false));
      audio.addEventListener('ended', () => setPlaying(false));
      await audio.play();
    } catch {
      setPlaying(false);
      setFeedback('试听生成失败，请检查该音色和 TTS Provider 状态');
    } finally {
      setPreviewingKey('');
    }
  };

  return createPortal(
    <div className="voice-picker-backdrop" onPointerDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="voice-picker-dialog" role="dialog" aria-modal="true" aria-label="选择配音音色">
        <header className="voice-picker-header">
          <div>
            <small>VOICE LIBRARY</small>
            <h3>选择配音音色</h3>
            <p>从已配置的 TTS Provider 中选择，并先试听再应用到配音节点。</p>
          </div>
          <button type="button" className="voice-picker-close" aria-label="关闭音色选择" onClick={onClose}>
            <CanvasIcon name="CloseOutlined" />
          </button>
        </header>

        <div className="voice-picker-body">
          <div className="voice-picker-browser">
            <label className="voice-picker-search">
              <CanvasIcon name="Search" />
              <input
                aria-label="搜索音色"
                value={query}
                placeholder="搜索音色、风格或 Provider"
                onChange={(event) => setQuery(event.target.value)}
              />
              <span>{filteredChoices.length}</span>
            </label>
            <div className="voice-picker-list" role="listbox" aria-label="可用音色">
              {filteredChoices.map((choice) => {
                const active = choice.key === draftKey;
                return (
                  <div
                    key={choice.key}
                    className={`voice-picker-option${active ? ' is-selected' : ''}`}
                    role="option"
                    aria-selected={active}
                    tabIndex={0}
                    data-voice-key={choice.key}
                    onClick={() => setDraftKey(choice.key)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        setDraftKey(choice.key);
                      }
                    }}
                  >
                    <span className="voice-picker-option-avatar">
                      <CanvasIcon name="AudioOutlined" />
                    </span>
                    <span className="voice-picker-option-copy">
                      <strong>{choice.displayName}</strong>
                      <small>{choice.providerName}{choice.meta ? ` · ${choice.meta}` : ''}</small>
                    </span>
                    <span className="voice-picker-option-type">预设</span>
                    {active ? <CanvasIcon name="CheckCircleFilled" /> : null}
                  </div>
                );
              })}
              {!filteredChoices.length ? (
                <div className="voice-picker-empty">
                  <CanvasIcon name="AudioOutlined" />
                  <strong>没有匹配的音色</strong>
                  <span>请检查后台 TTS Provider 的音色配置</span>
                </div>
              ) : null}
            </div>
          </div>

          <aside className="voice-picker-preview" aria-live="polite">
            <small>VOICE PREVIEW</small>
            {selectedVoice ? <>
              <div className="voice-picker-preview-hero">
                <span><CanvasIcon name="SoundOutlined" /></span>
                <div>
                  <h4>{selectedVoice.displayName}</h4>
                  <p>{selectedVoice.providerName}{selectedVoice.meta ? ` · ${selectedVoice.meta}` : ''}</p>
                </div>
              </div>
              <div className={`voice-picker-preview-wave${playing ? ' is-playing' : ''}`} aria-hidden="true">
                {Array.from({ length: 25 }, (_, index) => <i key={index} />)}
              </div>
              <button
                type="button"
                className="voice-picker-preview-play"
                aria-label={playing ? '暂停音色试听' : '试听当前音色'}
                disabled={Boolean(previewingKey)}
                onClick={() => { void preview(); }}
              >
                {previewingKey
                  ? <CanvasIcon name="LoadingOutlined" spin />
                  : <CanvasIcon name={playing ? 'Pause' : 'PlayCircleFilled'} />}
                <span>{previewingKey ? '正在生成试听…' : playing ? '暂停试听' : '试听这个音色'}</span>
              </button>
              <p className="voice-picker-preview-copy">“{previewText}”</p>
              <dl>
                <div><dt>Provider</dt><dd>{selectedVoice.providerName}</dd></div>
                <div><dt>模型</dt><dd>{selectedVoice.model || selectedVoice.platform || '默认 TTS 模型'}</dd></div>
                <div><dt>Speaker ID</dt><dd title={selectedVoice.speakerId}>{selectedVoice.speakerId}</dd></div>
              </dl>
              {feedback ? <p className="voice-picker-feedback">{feedback}</p> : null}
            </> : <div className="voice-picker-preview-empty">选择一个音色后可查看资源详情并试听。</div>}
          </aside>
        </div>

        <footer className="voice-picker-footer">
          <span>{selectedVoice ? `将使用「${selectedVoice.displayName}」生成配音` : '请选择一个音色'}</span>
          <div>
            <button type="button" onClick={onClose}>取消</button>
            <button
              type="button"
              className="is-primary"
              disabled={!selectedVoice}
              onClick={() => {
                if (!selectedVoice) return;
                audioRef.current?.pause();
                onConfirm(profileFromChoice(selectedVoice));
                onClose();
              }}
            >
              使用这个音色
            </button>
          </div>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
