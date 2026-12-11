import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { VoiceProfile } from '../../../types/creativeResource';
import CanvasIcon from './CanvasIcon';
import './character-picker-dialog.css';

export interface CharacterPickerOption {
  id: string;
  name: string;
  coverUrl?: string;
  category?: string;
  description?: string;
  voice?: string;
  voiceProfile?: VoiceProfile;
}

interface CharacterPickerDialogProps {
  characters: CharacterPickerOption[];
  selectedId?: string;
  onConfirm: (character: CharacterPickerOption | null) => void;
  onClose: () => void;
}

export default function CharacterPickerDialog({
  characters,
  selectedId,
  onConfirm,
  onClose,
}: CharacterPickerDialogProps) {
  const [draftId, setDraftId] = useState(selectedId || '');
  const [query, setQuery] = useState('');
  const selected = characters.find((character) => character.id === draftId) || null;
  const filtered = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    if (!keyword) return characters;
    return characters.filter((character) => (
      [character.name, character.category, character.description]
        .some((value) => String(value || '').toLowerCase().includes(keyword))
    ));
  }, [characters, query]);

  useEffect(() => {
    setDraftId(selectedId || '');
  }, [selectedId]);

  return createPortal(
    <div className="character-picker-backdrop" onPointerDown={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <section className="character-picker-dialog" role="dialog" aria-modal="true" aria-label="选择关联角色">
        <span className="character-picker-grabber" aria-hidden="true" />
        <header className="character-picker-header">
          <div>
            <small>CHARACTER LIBRARY</small>
            <h3>选择关联角色</h3>
            <p>关联角色后可以复用角色形象和已配置音色；也可以保持不关联。</p>
          </div>
          <button type="button" className="character-picker-close" aria-label="关闭角色选择" onClick={onClose}>
            <CanvasIcon name="CloseOutlined" />
          </button>
        </header>

        <div className="character-picker-body">
          <div className="character-picker-browser">
            <label className="character-picker-search">
              <CanvasIcon name="Search" />
              <input
                aria-label="搜索角色"
                value={query}
                placeholder="搜索角色名称、分类或描述"
                onChange={(event) => setQuery(event.target.value)}
              />
              <span>{filtered.length}</span>
            </label>
            <div className="character-picker-grid" role="listbox" aria-label="可用角色">
              <button
                type="button"
                className={`character-picker-none${draftId ? '' : ' is-selected'}`}
                role="option"
                aria-selected={!draftId}
                onClick={() => setDraftId('')}
              >
                <span><CanvasIcon name="UserOutlined" /></span>
                <strong>不关联角色</strong>
                <small>使用当前独立音色</small>
                {!draftId ? <CanvasIcon name="CheckCircleFilled" /> : null}
              </button>
              {filtered.map((character) => {
                const active = character.id === draftId;
                return (
                  <button
                    type="button"
                    key={character.id}
                    className={`character-picker-card${active ? ' is-selected' : ''}`}
                    role="option"
                    aria-selected={active}
                    data-character-id={character.id}
                    onClick={() => setDraftId(character.id)}
                  >
                    <span className="character-picker-cover">
                      {character.coverUrl
                        ? <img src={character.coverUrl} alt={character.name} loading="lazy" />
                        : <CanvasIcon name="UserOutlined" />}
                      {active ? <i><CanvasIcon name="CheckOutlined" /></i> : null}
                    </span>
                    <span className="character-picker-card-copy">
                      <strong>{character.name}</strong>
                      <small>{character.category || '角色资源'}</small>
                    </span>
                    <em className={character.voiceProfile || character.voice ? 'has-voice' : ''}>
                      {character.voiceProfile ? '音色已配置' : character.voice ? '已设置音色' : '暂无音色'}
                    </em>
                  </button>
                );
              })}
              {!filtered.length ? <p className="character-picker-empty">没有匹配的角色，请调整搜索关键词。</p> : null}
            </div>
          </div>

          <aside className="character-picker-preview" aria-live="polite">
            <small>CHARACTER PREVIEW</small>
            {selected ? <>
              <div className="character-picker-portrait">
                {selected.coverUrl
                  ? <img src={selected.coverUrl} alt={`${selected.name}预览`} />
                  : <CanvasIcon name="UserOutlined" />}
              </div>
              <h4>{selected.name}</h4>
              <p>{selected.category || '角色资源'}</p>
              <div className="character-picker-voice">
                <CanvasIcon name="AudioOutlined" />
                <span>
                  <strong>{selected.voiceProfile?.displayName || selected.voice || '尚未配置音色'}</strong>
                  <small>{selected.voiceProfile?.provider || (selected.voiceProfile || selected.voice ? 'TTS Provider' : '可在角色库配置')}</small>
                </span>
              </div>
              {selected.description ? <blockquote>{selected.description}</blockquote> : null}
            </> : <div className="character-picker-default">
              <span><CanvasIcon name="UserOutlined" /></span>
              <h4>保持不关联</h4>
              <p>节点会继续使用当前选择的独立音色，不会覆盖角色库中的数据。</p>
            </div>}
          </aside>
        </div>

        <footer className="character-picker-footer">
          <span>{selected ? `将关联「${selected.name}」` : '当前不关联角色'}</span>
          <div>
            <button type="button" onClick={onClose}>取消</button>
            <button
              type="button"
              className="is-primary"
              onClick={() => {
                onConfirm(selected);
                onClose();
              }}
            >
              {selected ? '关联这个角色' : '保持不关联'}
            </button>
          </div>
        </footer>
      </section>
    </div>,
    document.body,
  );
}
