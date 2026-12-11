export const SCENE_MAX = 20;
export const SCENE_PLANNED_MIN = 1;
export const SCENE_PLANNED_MAX = 100;
export const SCENE_NAME_MAX = 40;

export interface SceneDraft {
  id: string;
  name: string;
  imageUrl: string;
  plannedScriptCount: number;
  scriptIds: string[];
  note: string;
}

export interface SceneBriefLike {
  id?: string;
  name?: string;
  productName?: string;
  productModel?: string;
}

export interface SceneScriptLike {
  id: string;
  name: string;
  briefId?: string;
  briefName?: string;
  status?: string;
  duration?: string;
}

export interface SceneScriptOption {
  id: string;
  name: string;
  modelId: string;
  modelName: string;
  productName: string;
  briefId?: string;
  briefName?: string;
  status?: string;
  duration?: string;
}

export interface SceneModelCount {
  id: string;
  name: string;
  count: number;
}

export interface SceneNoticeRow {
  sceneId: string;
  sceneNumber: number;
  sceneName: string;
  imageUrl: string;
  plannedCount: number;
  selectedCount: number;
  note: string;
  models: SceneModelCount[];
  overLimit: boolean;
}

export interface SceneNoticePlan {
  rows: SceneNoticeRow[];
  totalPlanned: number;
  totalSelected: number;
  overLimitScenes: number;
  missingScriptIds: number;
}

const text = (value: string | undefined | null): string => (typeof value === 'string' ? value.trim() : '');

const firstText = (...values: Array<string | undefined | null>): string =>
  values.map(text).find(Boolean) || '';

export const clampPlannedCount = (value: unknown, fallback = 10): number => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(SCENE_PLANNED_MAX, Math.max(SCENE_PLANNED_MIN, Math.round(numeric)));
};

export const createSceneDraft = (index: number): SceneDraft => ({
  id: `scene-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
  name: `场景 ${index + 1}`,
  imageUrl: '',
  plannedScriptCount: 10,
  scriptIds: [],
  note: '',
});

export const sceneDisplayName = (scene: SceneDraft, index: number): string =>
  text(scene.name) || `场景 ${index + 1}`;

export const buildSceneScripts = (
  scripts: SceneScriptLike[],
  briefs: SceneBriefLike[],
): SceneScriptOption[] => {
  const briefsById = new Map(briefs.filter(brief => !!brief.id).map(brief => [brief.id as string, brief]));
  return scripts.map((script) => {
    const brief = script.briefId ? briefsById.get(script.briefId) : undefined;
    const modelName = firstText(
      brief?.productModel,
      brief?.productName,
      brief?.name,
      script.briefName,
      '未关联型号',
    );
    const productName = firstText(brief?.productName, brief?.name, script.briefName, modelName);
    const modelId = script.briefId ? `brief-${script.briefId}` : 'unlinked-scripts';
    return {
      id: script.id,
      name: firstText(script.name, '未命名脚本'),
      modelId,
      modelName,
      productName,
      briefId: script.briefId,
      briefName: firstText(brief?.name, script.briefName),
      status: script.status,
      duration: script.duration,
    };
  });
};

export const buildNoticePlan = (
  scenes: SceneDraft[],
  scripts: SceneScriptOption[],
): SceneNoticePlan => {
  const scriptsById = new Map(scripts.map(script => [script.id, script]));
  const usedScriptIds = new Set<string>();
  let totalPlanned = 0;
  let totalSelected = 0;
  let overLimitScenes = 0;
  let missingScriptIds = 0;

  const rows = scenes.map((scene, index) => {
    const selected: SceneScriptOption[] = [];
    scene.scriptIds.forEach((scriptId) => {
      const script = scriptsById.get(scriptId);
      if (!script) {
        missingScriptIds += 1;
        return;
      }
      if (usedScriptIds.has(scriptId)) return;
      usedScriptIds.add(scriptId);
      selected.push(script);
    });

    const modelGroups = new Map<string, SceneModelCount>();
    selected.forEach((script) => {
      const current = modelGroups.get(script.modelId);
      if (current) current.count += 1;
      else modelGroups.set(script.modelId, { id: script.modelId, name: script.modelName, count: 1 });
    });

    const plannedCount = Number.isFinite(scene.plannedScriptCount)
      ? Math.max(0, Math.round(scene.plannedScriptCount))
      : 0;
    const overLimit = selected.length > plannedCount;
    totalPlanned += plannedCount;
    totalSelected += selected.length;
    if (overLimit) overLimitScenes += 1;

    return {
      sceneId: scene.id,
      sceneNumber: index + 1,
      sceneName: sceneDisplayName(scene, index),
      imageUrl: scene.imageUrl,
      plannedCount,
      selectedCount: selected.length,
      note: scene.note,
      models: Array.from(modelGroups.values()),
      overLimit,
    };
  });

  return { rows, totalPlanned, totalSelected, overLimitScenes, missingScriptIds };
};

export const assignmentIndex = (
  scenes: SceneDraft[],
  activeSceneId: string,
): Map<string, { sceneNumber: number; sceneName: string }> => {
  const index = new Map<string, { sceneNumber: number; sceneName: string }>();
  scenes.forEach((scene, position) => {
    if (scene.id === activeSceneId) return;
    scene.scriptIds.forEach((scriptId) => {
      index.set(scriptId, {
        sceneNumber: position + 1,
        sceneName: sceneDisplayName(scene, position),
      });
    });
  });
  return index;
};

export const validateScenes = (scenes: SceneDraft[]): string => {
  if (!scenes.length) return '请先添加一个场景';
  if (scenes.length > SCENE_MAX) return `最多支持 ${SCENE_MAX} 个场景`;
  const owners = new Map<string, number>();
  for (let index = 0; index < scenes.length; index += 1) {
    const scene = scenes[index];
    if (!text(scene.name)) return `请填写第 ${index + 1} 个场景的名称`;
    if (text(scene.name).length > SCENE_NAME_MAX) return `第 ${index + 1} 个场景名称不能超过 ${SCENE_NAME_MAX} 个字`;
    if (!Number.isInteger(scene.plannedScriptCount)
      || scene.plannedScriptCount < SCENE_PLANNED_MIN
      || scene.plannedScriptCount > SCENE_PLANNED_MAX) {
      return `第 ${index + 1} 个场景的计划脚本数须为 ${SCENE_PLANNED_MIN}–${SCENE_PLANNED_MAX} 条`;
    }
    if (scene.scriptIds.length > scene.plannedScriptCount) {
      return `「${sceneDisplayName(scene, index)}」已选 ${scene.scriptIds.length} 条，超过计划 ${scene.plannedScriptCount} 条`;
    }
    for (const scriptId of scene.scriptIds) {
      const owner = owners.get(scriptId);
      if (owner) return `同一条脚本不能同时加入第 ${owner} 个和第 ${index + 1} 个场景`;
      owners.set(scriptId, index + 1);
    }
  }
  return '';
};

export const normalizeSceneDrafts = (value: unknown): SceneDraft[] => {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index) => {
    if (!item || typeof item !== 'object') return [];
    const record = item as Partial<SceneDraft>;
    const planned = clampPlannedCount(record.plannedScriptCount);
    const scriptIds = Array.isArray(record.scriptIds)
      ? record.scriptIds.filter((id): id is string => typeof id === 'string')
      : [];
    return [{
      id: typeof record.id === 'string' && record.id ? record.id : `scene-restored-${index}`,
      name: text(record.name).slice(0, SCENE_NAME_MAX) || `场景 ${index + 1}`,
      imageUrl: typeof record.imageUrl === 'string' ? record.imageUrl : '',
      plannedScriptCount: planned,
      scriptIds: scriptIds.slice(0, planned),
      note: typeof record.note === 'string' ? record.note.slice(0, 200) : '',
    }];
  }).slice(0, SCENE_MAX);
};

const csvCell = (value: string | number): string => {
  const safe = String(value).replace(/^[\s]*[=+@-]/, "'$&");
  return `"${safe.replace(/"/g, '""')}"`;
};

export const formatNoticeCsv = (rows: SceneNoticeRow[], projectTitle: string): string => {
  const header = ['片场号', '场景规划贴图', '产品型号', '总数量', '备注'];
  const body = rows.map(row => [
    `${row.sceneNumber}号-${row.sceneName}`,
    row.imageUrl.startsWith('data:') ? '已上传本地场景图' : row.imageUrl,
    row.models.length ? row.models.map(model => `${model.name} × ${model.count}`).join(' / ') : '待选脚本',
    row.plannedCount,
    row.note,
  ]);
  const title = projectTitle.trim() ? [[`项目：${projectTitle.trim()}`], []] : [];
  return `\ufeff${[...title, header, ...body].map(line => line.map(csvCell).join(',')).join('\r\n')}`;
};
