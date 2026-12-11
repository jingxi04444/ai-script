import { useEffect, useMemo, useState } from 'react';
import { CheckOutlined, SearchOutlined, SoundOutlined } from '@ant-design/icons';
import { Modal } from 'antd';
import { getScriptStatusLabel } from '../../../types/script';
import type { SceneDraft, SceneScriptOption } from './scenePlanning';
import { sceneDisplayName } from './scenePlanning';

interface SceneScriptPickerProps {
  open: boolean;
  scene: SceneDraft | null;
  sceneIndex: number;
  scripts: SceneScriptOption[];
  assigned: Map<string, { sceneNumber: number; sceneName: string }>;
  onClose: () => void;
  onConfirm: (scriptIds: string[]) => void;
}

const SceneScriptPicker = ({
  open,
  scene,
  sceneIndex,
  scripts,
  assigned,
  onClose,
  onConfirm,
}: SceneScriptPickerProps) => {
  const [selected, setSelected] = useState<string[]>([]);
  const [keyword, setKeyword] = useState('');
  const activeSceneId = scene?.id;

  useEffect(() => {
    if (!open || !scene) return;
    setSelected(scene.scriptIds);
    setKeyword('');
    // Reset only when another scene is opened; quota edits must keep the working selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeSceneId]);

  const planned = scene?.plannedScriptCount ?? 0;
  const remaining = Math.max(0, planned - selected.length);
  const visibleScripts = useMemo(() => {
    const normalized = keyword.trim().toLowerCase();
    if (!normalized) return scripts;
    return scripts.filter(script =>
      `${script.name} ${script.modelName} ${script.productName} ${script.briefName || ''}`
        .toLowerCase()
        .includes(normalized));
  }, [keyword, scripts]);

  const toggle = (scriptId: string) => {
    if (selected.includes(scriptId)) {
      setSelected(current => current.filter(id => id !== scriptId));
      return;
    }
    if (assigned.has(scriptId) || remaining <= 0) return;
    setSelected(current => [...current, scriptId]);
  };

  const title = scene
    ? `选择脚本 · ${String(sceneIndex + 1).padStart(2, '0')} ${sceneDisplayName(scene, sceneIndex)}`
    : '选择脚本';

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width={760}
      title={title}
      className="sp-picker-modal"
      destroyOnHidden
    >
      <div className="sp-picker">
        <div className="sp-picker-toolbar">
          <label className="sp-picker-search">
            <SearchOutlined />
            <input
              value={keyword}
              onChange={event => setKeyword(event.target.value)}
              placeholder="搜索脚本名称、产品型号"
              aria-label="搜索可加入的脚本"
            />
          </label>
          <span className={remaining === 0 ? 'sp-picker-quota is-full' : 'sp-picker-quota'}>
            已选 {selected.length} / {planned}
          </span>
        </div>

        {remaining === 0 && (
          <div className="sp-picker-tip">
            <CheckOutlined /> 本场景已达到计划数量，移除一条已选脚本后可替换。
          </div>
        )}

        <div className="sp-picker-list">
          {visibleScripts.length === 0 && (
            <div className="sp-picker-empty">
              {scripts.length === 0
                ? '当前项目还没有脚本，先完成「分镜脚本及润色」后再来选择。'
                : '没有匹配的脚本'}
            </div>
          )}
          {visibleScripts.map((script) => {
            const checked = selected.includes(script.id);
            const owner = assigned.get(script.id);
            const disabled = !!owner || (!checked && remaining <= 0);
            return (
              <label
                key={script.id}
                className={[
                  'sp-picker-row',
                  checked ? 'is-checked' : '',
                  disabled ? 'is-disabled' : '',
                ].filter(Boolean).join(' ')}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={disabled}
                  onChange={() => toggle(script.id)}
                />
                <span className="sp-picker-main">
                  <strong>{script.name}</strong>
                  <small>
                    {Array.from(new Set(
                      [script.modelName, script.briefName, script.duration].filter(Boolean),
                    )).join(' · ')}
                  </small>
                </span>
                {owner
                  ? <span className="sp-picker-owner">{owner.sceneNumber}号场景已用</span>
                  : <span className="sp-picker-status">{getScriptStatusLabel(script.status)}</span>}
              </label>
            );
          })}
        </div>

        <div className="sp-picker-foot">
          <span>
            <SoundOutlined />
            计划 {planned} 条，已选 {selected.length} 条
            {remaining > 0 ? `，还可加入 ${remaining} 条` : '，已满'}
          </span>
          <div className="sp-picker-actions">
            <button type="button" className="sp-btn sp-btn-ghost" onClick={onClose}>取消</button>
            <button type="button" className="sp-btn sp-btn-primary" onClick={() => onConfirm(selected)}>
              确定加入
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
};

export default SceneScriptPicker;
