import type { WorkflowSelectedAsset, WorkflowScriptShot } from '../types/workflow';

const GENERIC_ASSET_WORDS = new Set([
  '角色', '人物', '场景', '道具', '产品', '主场景', '素材', '参考', '图片', '视频',
]);

const normalize = (value: string) => String(value || '')
  .toLowerCase()
  .replace(/[\s·,，。；;:：/\\/|()[\]{}<>《》"'“”‘’_-]+/g, '');

const longestCommonPhrase = (source: string, assetName: string) => {
  const left = String(source || '').toLowerCase();
  const right = String(assetName || '').toLowerCase();
  if (!left || !right) return '';
  let best = '';
  let previous = new Array(right.length + 1).fill(0);
  for (let leftIndex = 1; leftIndex <= left.length; leftIndex += 1) {
    const current = new Array(right.length + 1).fill(0);
    for (let rightIndex = 1; rightIndex <= right.length; rightIndex += 1) {
      if (left[leftIndex - 1] !== right[rightIndex - 1]) continue;
      current[rightIndex] = previous[rightIndex - 1] + 1;
      const candidate = left.slice(leftIndex - current[rightIndex], leftIndex);
      if (candidate.length > best.length) best = candidate;
    }
    previous = current;
  }
  const meaningful = normalize(best);
  return meaningful.length >= 2 && !GENERIC_ASSET_WORDS.has(meaningful) ? best : '';
};

const isMeaningfulAssetPhrase = (
  asset: WorkflowSelectedAsset,
  phrase: string,
  matchingName = asset.name,
) => {
  const name = normalize(matchingName);
  const matched = normalize(phrase);
  if (!name || !matched) return false;
  if (matched === name) return true;
  if (matched.length >= 3) return true;
  // Short role aliases are common ("旁白者" -> "旁白"); for scenes/props only
  // accept a two-character suffix such as "场地" to avoid matching "面试"
  // inside "面试官" to an unrelated "驾校面试间主场景".
  return asset.type === 'character' || name.endsWith(matched);
};

const matchingNameForAsset = (
  asset: WorkflowSelectedAsset,
  assets: WorkflowSelectedAsset[],
) => {
  const name = String(asset.name || '').trim();
  const prefix = assets
    .filter((candidate) => candidate.id !== asset.id && candidate.name)
    .map((candidate) => String(candidate.name).trim())
    .filter((candidate) => candidate.length < name.length && name.startsWith(candidate))
    .sort((left, right) => right.length - left.length)[0];
  return prefix ? name.slice(prefix.length).trim() || name : name;
};

const isInsideMention = (text: string, index: number, assetNames: string[]) => {
  return assetNames.some((name) => {
    const mention = `@${name}`;
    let from = 0;
    while (from < text.length) {
      const start = text.indexOf(mention, from);
      if (start < 0) return false;
      if (index >= start && index < start + mention.length) return true;
      from = start + mention.length;
    }
    return false;
  });
};

const replaceFirstFreeOccurrence = (
  text: string,
  phrase: string,
  replacement: string,
  assetNames: string[],
) => {
  let from = 0;
  while (from < text.length) {
    const index = text.indexOf(phrase, from);
    if (index < 0) return text;
    if (!isInsideMention(text, index, assetNames)) {
      return text.slice(0, index) + replacement + text.slice(index + phrase.length);
    }
    from = index + phrase.length;
  }
  return text;
};

const shotText = (shot: WorkflowScriptShot) => normalize([
  shot.scene,
  shot.type,
  shot.camera,
  shot.shotPrompt,
].filter(Boolean).join(' '));

/**
 * Select only assets referenced by this shot's content. A full name match wins;
 * otherwise require meaningful two-character overlap so generic words such as
 * "场景" do not pull every scene into every prompt.
 */
export const selectRelevantAssetsForShot = (
  assets: WorkflowSelectedAsset[],
  shot: WorkflowScriptShot,
) => {
  const text = shotText(shot);
  if (!text) return [];
  const scored = assets
    .map((asset) => {
      const matchingName = matchingNameForAsset(asset, assets);
      const name = normalize(matchingName);
      if (!name) return { asset, score: 0 };
      if (text.includes(name)) return { asset, score: 100 + name.length };
      const phrase = longestCommonPhrase(text, matchingName);
      return {
        asset,
        score: isMeaningfulAssetPhrase(asset, phrase, matchingName)
          ? normalize(phrase).length * 10
          : 0,
      };
    })
    .filter((item) => item.score > 0);

  // Select independently by asset type. Otherwise four strong character
  // matches can consume the overall limit and hide relevant scenes/props.
  return (['character', 'scene', 'prop'] as const).flatMap((type) =>
    scored
      .filter((item) => item.asset.type === type)
      .sort((left, right) => right.score - left.score)
      .slice(0, type === 'prop' ? 4 : 3)
      .map((item) => item.asset),
  );
};

/**
 * Put a full hoverable @asset mention where the corresponding entity appears.
 * Do not append a detached reference list at the end of the prompt.
 */
export const injectRelevantAssetMentions = (
  value: string,
  assets: WorkflowSelectedAsset[],
) => {
  let result = String(value || '');
  const ordered = [...assets]
    .sort((left, right) => right.name.length - left.name.length);
  const assetNames = ordered.map((asset) => asset.name);
  ordered.forEach((asset) => {
      if (!asset.name || result.includes(`@${asset.name}`)) return;
      if (result.includes(asset.name)) {
        result = replaceFirstFreeOccurrence(result, asset.name, `@${asset.name}`, assetNames);
        return;
      }
      const matchingName = matchingNameForAsset(asset, ordered);
      const phrase = longestCommonPhrase(result, matchingName);
      if (isMeaningfulAssetPhrase(asset, phrase, matchingName)) {
        result = replaceFirstFreeOccurrence(result, phrase, `@${asset.name}`, assetNames);
      }
    });
  return result;
};
