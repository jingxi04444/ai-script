import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { message } from 'antd';
import {
  CheckOutlined,
  CloseOutlined,
  DeleteOutlined,
  DownloadOutlined,
  InfoCircleOutlined,
  LoadingOutlined,
  PictureOutlined,
  PlusOutlined,
  SaveOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { briefApi } from '../../../api/brief';
import { fileApi } from '../../../api/asset';
import { scriptApi } from '../../../api/script';
import { sceneNoticeApi } from '../../../api/sceneNotice';
import { config } from '../../../config';
import {
  SCENE_MAX,
  SCENE_NAME_MAX,
  SCENE_PLANNED_MAX,
  SCENE_PLANNED_MIN,
  assignmentIndex,
  buildNoticePlan,
  buildSceneScripts,
  createSceneDraft,
  formatNoticeCsv,
  normalizeSceneDrafts,
  validateScenes,
} from './scenePlanning';
import type { SceneDraft, SceneScriptOption } from './scenePlanning';
import SceneNoticeTable from './SceneNoticeTable';
import SceneScriptPicker from './SceneScriptPicker';
import './scene-planning-panel.css';

interface ScenePlanningPanelProps {
  projectId: string | null;
  projectTitle: string;
}

interface StoredSceneDraft {
  version: number;
  scenes: SceneDraft[];
}

const draftKey = (projectId: string | null) => `ai-script:scene-notice:v2:${projectId || 'draft'}`;

const readStoredScenes = (projectId: string | null): SceneDraft[] | null => {
  try {
    const raw = localStorage.getItem(draftKey(projectId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredSceneDraft>;
    const scenes = normalizeSceneDrafts(parsed.scenes);
    return scenes.length ? scenes : null;
  } catch {
    return null;
  }
};

const compressImage = (file: File): Promise<string> => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onerror = () => reject(new Error('图片读取失败'));
  reader.onload = () => {
    const image = new Image();
    image.onerror = () => reject(new Error('图片解析失败'));
    image.onload = () => {
      const maxSide = 1280;
      const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(image.width * scale));
      canvas.height = Math.max(1, Math.round(image.height * scale));
      const context = canvas.getContext('2d');
      if (!context) {
        resolve(String(reader.result));
        return;
      }
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/jpeg', 0.82));
    };
    image.src = String(reader.result);
  };
  reader.readAsDataURL(file);
});

const ScenePlanningPanel = ({ projectId, projectTitle }: ScenePlanningPanelProps) => {
  const [initialDraft] = useState(() => readStoredScenes(projectId));
  const hadLocalDraft = useRef<boolean>(initialDraft !== null);
  const [scenes, setScenes] = useState<SceneDraft[]>(() => initialDraft || [createSceneDraft(0)]);
  const [scripts, setScripts] = useState<SceneScriptOption[]>([]);
  const [loadingScripts, setLoadingScripts] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [pickerSceneId, setPickerSceneId] = useState<string | null>(null);
  const [uploadingSceneId, setUploadingSceneId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [serverVersion, setServerVersion] = useState<number | null>(null);

  const plan = useMemo(() => buildNoticePlan(scenes, scripts), [scenes, scripts]);
  const scriptsById = useMemo(() => new Map(scripts.map(script => [script.id, script])), [scripts]);
  const pickerScene = pickerSceneId ? scenes.find(scene => scene.id === pickerSceneId) || null : null;
  const pickerSceneIndex = pickerScene ? scenes.findIndex(scene => scene.id === pickerScene.id) : 0;
  const pickerAssigned = useMemo(
    () => (pickerScene ? assignmentIndex(scenes, pickerScene.id) : new Map()),
    [pickerScene, scenes],
  );

  const loadProjectScripts = useCallback(async () => {
    if (!projectId) {
      setScripts([]);
      setLoadError('');
      return;
    }
    setLoadingScripts(true);
    try {
      const [scriptResult, briefResult] = await Promise.allSettled([
        scriptApi.getList(projectId),
        briefApi.getList(projectId),
      ]);
      if (scriptResult.status === 'rejected') throw scriptResult.reason;
      const briefs = briefResult.status === 'fulfilled' ? briefResult.value : [];
      setScripts(buildSceneScripts(scriptResult.value, briefs));
      setLoadError(briefResult.status === 'rejected' ? '脚本已加载，产品型号信息暂不可用' : '');
    } catch {
      setLoadError('脚本加载失败，请检查网络后重试');
    } finally {
      setLoadingScripts(false);
    }
  }, [projectId]);

  useEffect(() => {
    void loadProjectScripts();
  }, [loadProjectScripts]);

  useEffect(() => {
    if (!projectId || config.useMock || hadLocalDraft.current) return;
    let canceled = false;
    void sceneNoticeApi.get(projectId).then((record) => {
      const restored = normalizeSceneDrafts(record?.draft?.scenes);
      if (canceled || !restored.length) return;
      setScenes(restored);
      setServerVersion(record?.version ?? null);
      setDirty(false);
    }).catch(() => { /* A missing server draft should not block the local planner. */ });
    return () => { canceled = true; };
  }, [projectId]);

  useEffect(() => {
    try {
      localStorage.setItem(draftKey(projectId), JSON.stringify({ version: 2, scenes } satisfies StoredSceneDraft));
    } catch {
      /* Private browsing and a full quota should not break editing. */
    }
  }, [projectId, scenes]);

  useEffect(() => {
    if (loadingScripts || loadError || !scripts.length) return;
    const known = new Set(scripts.map(script => script.id));
    setScenes((current) => {
      let changed = false;
      const next = current.map((scene) => {
        const scriptIds = scene.scriptIds.filter(id => known.has(id));
        if (scriptIds.length === scene.scriptIds.length) return scene;
        changed = true;
        return { ...scene, scriptIds };
      });
      return changed ? next : current;
    });
  }, [loadError, loadingScripts, scripts]);

  const patchScene = (sceneId: string, patch: Partial<SceneDraft>) => {
    setDirty(true);
    setScenes(current => current.map(scene => (scene.id === sceneId ? { ...scene, ...patch } : scene)));
  };

  const addScene = () => {
    if (scenes.length >= SCENE_MAX) {
      message.warning(`最多支持 ${SCENE_MAX} 个场景`);
      return;
    }
    setDirty(true);
    setScenes(current => [...current, createSceneDraft(current.length)]);
  };

  const removeScene = (sceneId: string) => {
    if (scenes.length <= 1) {
      message.warning('至少保留一个场景');
      return;
    }
    setDirty(true);
    setScenes(current => current.filter(scene => scene.id !== sceneId));
    if (pickerSceneId === sceneId) setPickerSceneId(null);
  };

  const updateSceneScripts = (sceneId: string, scriptIds: string[]) => {
    patchScene(sceneId, { scriptIds });
    setPickerSceneId(null);
  };

  const uploadSceneImage = async (sceneId: string, file: File) => {
    if (!file.type.startsWith('image/')) {
      message.warning('请选择图片文件');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      message.warning('图片不能超过 10MB');
      return;
    }
    setUploadingSceneId(sceneId);
    try {
      if (config.useMock || !projectId) {
        patchScene(sceneId, { imageUrl: await compressImage(file) });
      } else {
        try {
          const uploaded = await fileApi.upload(file, 'scene-planning');
          patchScene(sceneId, { imageUrl: uploaded.url });
        } catch {
          patchScene(sceneId, { imageUrl: await compressImage(file) });
          message.warning('图片上传失败，已暂存在本机草稿');
        }
      }
    } catch (error) {
      message.error(error instanceof Error ? error.message : '场景图上传失败');
    } finally {
      setUploadingSceneId(null);
    }
  };

  const exportCsv = () => {
    const csv = formatNoticeCsv(plan.rows, projectTitle);
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${projectTitle.trim() || '项目'}-场景通告表.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const saveNotice = async () => {
    const issue = validateScenes(scenes);
    if (issue) {
      message.warning(issue);
      return;
    }
    if (!projectId) {
      message.warning('请先保存项目，再保存场景通告表');
      return;
    }
    try {
      localStorage.setItem(draftKey(projectId), JSON.stringify({ version: 2, scenes } satisfies StoredSceneDraft));
    } catch {
      /* The project save below still persists the draft on the server. */
    }
    if (config.useMock) {
      setDirty(false);
      message.success('已保存到本机草稿');
      return;
    }
    setSaving(true);
    try {
      const record = await sceneNoticeApi.save(projectId, { scenes });
      setServerVersion(record.version ?? null);
      setDirty(false);
      message.success(record.version ? `场景通告表已保存 · V${record.version}` : '场景通告表已保存');
    } catch (error) {
      message.error(error instanceof Error ? error.message : '保存失败，请稍后重试');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="scene-planner">
      <header className="sp-header">
        <div className="sp-title">
          <span className="sp-step">04</span>
          <div>
            <span className="sp-eyebrow">PRE-PRODUCTION</span>
            <h1>场景规划</h1>
          </div>
        </div>
        <div className="sp-summary" aria-label="场景规划概览">
          <span><strong>{scenes.length}</strong> 个场景</span>
          <span><strong>{plan.totalPlanned}</strong> 计划脚本</span>
          <span className={plan.overLimitScenes ? 'is-over' : ''}><strong>{plan.totalSelected}</strong> 已选</span>
        </div>
        <div className="sp-header-actions">
          <span className={`sp-save-state ${dirty ? 'is-dirty' : ''}`}>
            {dirty ? '未保存' : serverVersion ? `已保存 · V${serverVersion}` : '已保存'}
          </span>
          <button type="button" className="sp-btn sp-btn-primary" onClick={() => void saveNotice()} disabled={saving}>
            {saving ? <LoadingOutlined spin /> : <SaveOutlined />}
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </header>

      {loadError && (
        <div className="sp-alert" role="status">
          <InfoCircleOutlined />
          <span>{loadError}</span>
          <button type="button" onClick={() => void loadProjectScripts()}>重试</button>
        </div>
      )}
      {plan.overLimitScenes > 0 && (
        <div className="sp-alert is-over" role="alert">
          <InfoCircleOutlined />
          <span>{plan.overLimitScenes} 个场景的已选脚本超过计划数量，请移除多余脚本后再保存。</span>
        </div>
      )}

      <section className="sp-scenes" aria-label="场景与脚本分配">
        <div className="sp-section-head">
          <div>
            <h2>场景与脚本</h2>
            <span>{scenes.length} / {SCENE_MAX}</span>
          </div>
          {loadingScripts && <span className="sp-loading"><LoadingOutlined spin /> 正在加载项目脚本</span>}
        </div>

        <div className="sp-scene-grid">
          {scenes.map((scene, index) => {
            const selectedScripts = scene.scriptIds
              .map(scriptId => scriptsById.get(scriptId))
              .filter((script): script is SceneScriptOption => !!script);
            const selectedCount = selectedScripts.length;
            const planned = scene.plannedScriptCount;
            const overLimit = selectedCount > planned;
            const full = selectedCount >= planned && !overLimit;
            const remaining = Math.max(0, planned - selectedCount);
            const percent = planned > 0 ? Math.min(100, Math.round((selectedCount / planned) * 100)) : 0;
            return (
              <article key={scene.id} className={`sp-scene-card ${overLimit ? 'is-over' : ''} ${full ? 'is-full' : ''}`}>
                <div className="sp-cover">
                  <label className="sp-cover-hit" title={scene.imageUrl ? '更换场景图' : '上传场景图'}>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) void uploadSceneImage(scene.id, file);
                        event.currentTarget.value = '';
                      }}
                    />
                    {scene.imageUrl
                      ? <img src={scene.imageUrl} alt={`${scene.name}场景参考`} />
                      : (
                        <span className="sp-cover-empty">
                          <PictureOutlined />
                          <span>上传场景图</span>
                        </span>
                      )}
                    <span className="sp-cover-action">
                      {uploadingSceneId === scene.id
                        ? <><LoadingOutlined spin /> 上传中…</>
                        : <><UploadOutlined /> {scene.imageUrl ? '更换图片' : '上传图片'}</>}
                    </span>
                  </label>
                  <span className="sp-cover-index">{String(index + 1).padStart(2, '0')}</span>
                  <button
                    type="button"
                    className="sp-scene-delete"
                    aria-label={`删除第 ${index + 1} 个场景`}
                    title="删除场景"
                    onClick={() => removeScene(scene.id)}
                  >
                    <DeleteOutlined />
                  </button>
                </div>

                <div className="sp-scene-body">
                  <div className="sp-scene-title">
                    <input
                      className="sp-scene-name"
                      aria-label={`第 ${index + 1} 个场景名称`}
                      value={scene.name}
                      maxLength={SCENE_NAME_MAX}
                      placeholder={`场景 ${index + 1}`}
                      onChange={event => patchScene(scene.id, { name: event.target.value })}
                      onBlur={() => {
                        if (!scene.name.trim()) patchScene(scene.id, { name: `场景 ${index + 1}` });
                      }}
                    />
                    {overLimit
                      ? <span className="sp-state is-over">超出 {selectedCount - planned}</span>
                      : full
                        ? <span className="sp-state is-full">已满</span>
                        : <span className="sp-state">{selectedCount}/{planned}</span>}
                  </div>

                  <div className="sp-quota-row">
                    <span className="sp-quota-label">计划脚本</span>
                    <div className="sp-stepper">
                      <button
                        type="button"
                        aria-label={`减少${scene.name}的计划脚本数`}
                        disabled={planned <= SCENE_PLANNED_MIN}
                        onClick={() => patchScene(scene.id, { plannedScriptCount: planned - 1 })}
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={SCENE_PLANNED_MIN}
                        max={SCENE_PLANNED_MAX}
                        aria-label={`${scene.name}的计划脚本数`}
                        value={Number.isFinite(planned) ? planned : ''}
                        onChange={(event) => {
                          const next = Number(event.target.value);
                          patchScene(scene.id, { plannedScriptCount: Number.isFinite(next) ? next : SCENE_PLANNED_MIN });
                        }}
                      />
                      <button
                        type="button"
                        aria-label={`增加${scene.name}的计划脚本数`}
                        disabled={planned >= SCENE_PLANNED_MAX}
                        onClick={() => patchScene(scene.id, { plannedScriptCount: planned + 1 })}
                      >
                        +
                      </button>
                    </div>
                    <span className="sp-quota-unit">条</span>
                  </div>

                  <div className={`sp-progress ${overLimit ? 'is-over' : ''}`} aria-hidden="true">
                    <i style={{ width: `${percent}%` }} />
                  </div>

                  <div className="sp-script-list">
                    {selectedScripts.length === 0 && (
                      <p className="sp-script-empty">还没有选择脚本</p>
                    )}
                    {selectedScripts.map(script => (
                      <div className="sp-script" key={script.id}>
                        <span className="sp-script-name" title={script.name}>{script.name}</span>
                        <span className="sp-script-model">{script.modelName}</span>
                        <button
                          type="button"
                          aria-label={`从${scene.name}移除${script.name}`}
                          title="移除脚本"
                          onClick={() => patchScene(scene.id, {
                            scriptIds: scene.scriptIds.filter(id => id !== script.id),
                          })}
                        >
                          <CloseOutlined />
                        </button>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    className={`sp-pick-button ${full ? 'is-full' : ''}`}
                    disabled={full || overLimit}
                    onClick={() => setPickerSceneId(scene.id)}
                  >
                    {overLimit
                      ? <><InfoCircleOutlined /> 请先移除 {selectedCount - planned} 条</>
                      : full
                        ? <><CheckOutlined /> 已选满，移除后可替换</>
                        : <><PlusOutlined /> 选择脚本 · 还可加入 {remaining} 条</>}
                  </button>
                </div>
              </article>
            );
          })}

          <button
            type="button"
            className="sp-add-scene"
            onClick={addScene}
            disabled={scenes.length >= SCENE_MAX}
            title={scenes.length >= SCENE_MAX ? `最多 ${SCENE_MAX} 个场景` : '添加场景'}
          >
            <PlusOutlined />
            <strong>添加场景</strong>
            <span>{scenes.length} / {SCENE_MAX}</span>
          </button>
        </div>
      </section>

      <section className="sp-board" aria-label="场景通告表">
        <div className="sp-board-head">
          <div className="sp-board-title">
            <span className="sp-eyebrow">SHOOTING NOTICE</span>
            <h2>通告表</h2>
            <span className="sp-board-tag">实时生成</span>
          </div>
          <div className="sp-board-actions">
            <span>计划 {plan.totalPlanned} 条 · 已选 {plan.totalSelected} 条</span>
            <button type="button" className="sp-btn sp-btn-ghost" onClick={exportCsv} disabled={!plan.rows.length}>
              <DownloadOutlined /> 导出 CSV
            </button>
          </div>
        </div>
        <SceneNoticeTable
          rows={plan.rows}
          onNoteChange={(sceneId, note) => patchScene(sceneId, { note })}
        />
      </section>

      <SceneScriptPicker
        open={!!pickerScene}
        scene={pickerScene}
        sceneIndex={pickerSceneIndex}
        scripts={scripts}
        assigned={pickerAssigned}
        onClose={() => setPickerSceneId(null)}
        onConfirm={scriptIds => {
          if (pickerScene) updateSceneScripts(pickerScene.id, scriptIds);
        }}
      />
    </div>
  );
};

export default ScenePlanningPanel;
