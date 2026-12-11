import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';

const ts = createRequire(import.meta.url)('typescript');
const source = await readFile(new URL('../src/pages/Workspace/ScenePlanning/scenePlanning.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
}).outputText;
const {
  buildNoticePlan,
  buildSceneScripts,
  formatNoticeCsv,
  normalizeSceneDrafts,
  validateScenes,
} = await import(`data:text/javascript;base64,${Buffer.from(compiled).toString('base64')}`);

const briefs = [
  { id: 'b1', name: '甲产品', productName: '甲产品', productModel: 'A型号' },
  { id: 'b2', name: '乙产品', productName: '乙产品', productModel: 'B型号' },
];
const scripts = [
  { id: 's1', name: '脚本一', briefId: 'b1', status: 'approved' },
  { id: 's2', name: '脚本二', briefId: 'b1', status: 'draft' },
  { id: 's3', name: '脚本三', briefId: 'b2', status: 'approved' },
];
const scene = (patch = {}) => ({
  id: 'scene-1', name: '白色系厨房', imageUrl: '/scene-planning/a.jpg',
  plannedScriptCount: 5, scriptIds: [], note: '', ...patch,
});

test('scenes keep an explicit quota and group selected scripts by product model', () => {
  const options = buildSceneScripts(scripts, briefs);
  const plan = buildNoticePlan([scene({ scriptIds: ['s1', 's2', 's3'] })], options);
  assert.equal(plan.rows.length, 1);
  assert.equal(plan.totalPlanned, 5);
  assert.equal(plan.totalSelected, 3);
  assert.equal(plan.rows[0].selectedCount, 3);
  assert.equal(plan.rows[0].overLimit, false);
  assert.deepEqual(plan.rows[0].models.map(model => [model.name, model.count]), [['A型号', 2], ['B型号', 1]]);
  assert.equal(validateScenes([scene({ scriptIds: ['s1', 's2', 's3'] })]), '');
});

test('a scene cannot exceed its planned script count', () => {
  const options = buildSceneScripts(scripts, briefs);
  const over = scene({ plannedScriptCount: 2, scriptIds: ['s1', 's2', 's3'] });
  const plan = buildNoticePlan([over], options);
  assert.equal(plan.rows[0].overLimit, true);
  assert.equal(plan.overLimitScenes, 1);
  assert.match(validateScenes([over]), /超过计划/);
});

test('one script cannot be assigned to two scenes', () => {
  const options = buildSceneScripts(scripts, briefs);
  const first = scene({ scriptIds: ['s1', 's2'] });
  const second = scene({ id: 'scene-2', name: '黑白厨房', scriptIds: ['s1', 's3'] });
  assert.match(validateScenes([first, second]), /同一条脚本/);
  const plan = buildNoticePlan([first, second], options);
  assert.equal(plan.rows[0].selectedCount, 2);
  assert.equal(plan.rows[1].selectedCount, 1);
  assert.equal(plan.totalSelected, 3);
});

test('the notice table exports the five shooting columns in order', () => {
  const options = buildSceneScripts(scripts, briefs);
  const plan = buildNoticePlan([scene({ scriptIds: ['s1', 's3'], note: '侧吸油烟机' })], options);
  const csv = formatNoticeCsv(plan.rows, '厨房项目');
  const lines = csv.replace(/^\ufeff/, '').split('\r\n');
  assert.deepEqual(lines.at(-2).split(','), ['"片场号"', '"场景规划贴图"', '"产品型号"', '"总数量"', '"备注"']);
  assert.deepEqual(lines.at(-1).split(','), [
    '"1号-白色系厨房"', '"/scene-planning/a.jpg"', '"A型号 × 1 / B型号 × 1"', '"5"', '"侧吸油烟机"',
  ]);
});

test('legacy scene drafts keep their scene definitions but start with no scripts', () => {
  const legacy = normalizeSceneDrafts([{ name: '旧场景', imageUrl: '/old.jpg', note: '旧备注' }]);
  assert.equal(legacy.length, 1);
  assert.equal(legacy[0].name, '旧场景');
  assert.equal(legacy[0].imageUrl, '/old.jpg');
  assert.equal(legacy[0].plannedScriptCount, 10);
  assert.deepEqual(legacy[0].scriptIds, []);
  const restored = normalizeSceneDrafts([{ id: 's', name: '新场景', imageUrl: '', note: '', plannedScriptCount: 8, scriptIds: ['s1'] }]);
  assert.equal(restored[0].plannedScriptCount, 8);
  assert.deepEqual(restored[0].scriptIds, ['s1']);
});
