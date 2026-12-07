import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { AMapRouteParser } from '../app/src/amap/route-parser.js';
import { Maneuver, createRoute, createStep } from '../app/src/amap/route-model.js';
import { CoordinateDatum, createGcj02Coordinate } from '../app/src/geo/coordinate.js';
import {
  createHudRouteModel,
  selectHudRouteStepContext,
} from '../app/src/hud/route-geometry-model.js';

const FIXTURE_URL = new URL('../test-fixtures/amap/walking-hud-route.synthetic.json', import.meta.url);

async function fixture() {
  return JSON.parse(await readFile(FIXTURE_URL, 'utf8'));
}

test('高德 polyline 规范化：过滤空点、连续重复点、损坏点和越界点', async () => {
  const route = new AMapRouteParser().parse(await fixture());

  assert.deepEqual(route.steps.map(step => step.polyline.length), [2, 2, 0, 1]);
  assert.deepEqual(route.steps[0].polyline.map(({ lng, lat }) => [lng, lat]), [
    [120, 30],
    [120.0005, 30],
  ]);
  assert.deepEqual(route.steps[1].polyline.map(({ lng, lat }) => [lng, lat]), [
    [120.0005, 30],
    [120.0005, 30.0005],
  ]);
  assert.equal(route.steps[2].instruction, '穿过室内连廊');
  assert.equal(route.steps[3].polyline[0].datum, CoordinateDatum.GCJ02);
});

test('HudRouteModel：多 step 合并共享边界并保留 step/maneuver/instruction 关联', async () => {
  const route = new AMapRouteParser().parse(await fixture());
  const model = createHudRouteModel(route);

  assert.equal(model.geometry.points.length, 4);
  assert.deepEqual(model.geometry.steps.map(step => step.pointIndexes), [
    [0, 1],
    [1, 2],
    [],
    [3],
  ]);
  assert.deepEqual(model.geometry.points[1].stepRefs, [
    { stepIndex: 0, maneuver: Maneuver.STRAIGHT, instruction: '沿测试步道向东直行' },
    { stepIndex: 1, maneuver: Maneuver.LEFT, instruction: '左转进入示例路' },
  ]);
  assert.deepEqual(model.geometry.segments.map(segment => [
    segment.fromPointIndex,
    segment.toPointIndex,
    segment.stepIndex,
  ]), [
    [0, 1, 0],
    [1, 2, 1],
  ]);
  assert.equal(model.geometry.bounds.minLng, 120);
  assert.equal(model.geometry.bounds.maxLat, 30.0007);
});

test('HudRouteModel：空 polyline 安全保留 step，且不会跨空 step 伪造连线', async () => {
  const model = createHudRouteModel(new AMapRouteParser().parse(await fixture()));
  const emptyStep = model.geometry.steps[2];

  assert.deepEqual(emptyStep.pointIndexes, []);
  assert.equal(emptyStep.instruction, '穿过室内连廊');
  assert.equal(model.geometry.segments.some(segment => segment.toPointIndex === 3), false);
});

test('HudRouteModel：单点 step 有关联但没有零长度 segment', async () => {
  const model = createHudRouteModel(new AMapRouteParser().parse(await fixture()));
  const lastStep = model.geometry.steps[3];

  assert.deepEqual(lastStep.pointIndexes, [3]);
  assert.equal(lastStep.maneuver, Maneuver.ARRIVE);
  assert.equal(model.geometry.segments.some(segment => segment.stepIndex === 3), false);
});

test('HudRouteModel：适配层再次过滤损坏点且不把 WGS84 当作 GCJ-02', () => {
  const step = createStep({
    index: 0,
    instruction: '继续步行',
    orientation: '',
    roadName: '',
    distanceM: 1,
    durationS: 1,
    action: '直行',
    assistantAction: '',
    walkType: '',
    maneuver: Maneuver.STRAIGHT,
    polyline: [
      createGcj02Coordinate(120, 30),
      { lng: 181, lat: 30, datum: CoordinateDatum.GCJ02 },
      { lng: 120.1, lat: 30.1, datum: CoordinateDatum.WGS84 },
      createGcj02Coordinate(120.0001, 30.0001),
    ],
    start: null,
    end: null,
  });
  const route = createRoute({ totalDistanceM: 1, totalDurationS: 1, polyline: [], steps: [step] });

  assert.deepEqual(createHudRouteModel(route).geometry.points.map(({ lng, lat }) => [lng, lat]), [
    [120, 30],
    [120.0001, 30.0001],
  ]);
});

test('HudRouteModel：保留非连续重访点的折返线段顺序', () => {
  const first = createGcj02Coordinate(120, 30);
  const second = createGcj02Coordinate(120.0001, 30.0001);
  const step = createStep({
    index: 0,
    instruction: '沿原路折返',
    orientation: '',
    roadName: '测试折返路',
    distanceM: 2,
    durationS: 2,
    action: '折返',
    assistantAction: '',
    walkType: '',
    maneuver: Maneuver.UTURN,
    polyline: [first, first, second, first],
    start: first,
    end: first,
  });
  const route = createRoute({ totalDistanceM: 2, totalDurationS: 2, polyline: [], steps: [step] });
  const model = createHudRouteModel(route);

  assert.deepEqual(model.geometry.steps[0].pointIndexes, [0, 1, 0]);
  assert.deepEqual(model.geometry.segments.map(segment => [segment.fromPointIndex, segment.toPointIndex]), [
    [0, 1],
    [1, 0],
  ]);
});

test('当前/下一 step 上下文与现有文字 HUD 使用同一 index、maneuver 和中文 instruction', async () => {
  const model = createHudRouteModel(new AMapRouteParser().parse(await fixture()));
  const context = selectHudRouteStepContext(model, 1);

  assert.equal(context.currentStep.stepIndex, 1);
  assert.equal(context.currentStep.maneuver, Maneuver.LEFT);
  assert.equal(context.currentStep.instruction, '左转进入示例路');
  assert.equal(context.nextStep.stepIndex, 2);
  assert.equal(context.nextStep.instruction, '穿过室内连廊');
  assert.deepEqual(selectHudRouteStepContext(model, 3).nextStep, null);
});

test('HudRouteModel：错误模型输入抛出不含网络或 Key 的 TypeError', () => {
  assert.throws(
    () => createHudRouteModel({ steps: null }),
    error => error instanceof TypeError && /steps/.test(error.message),
  );
});
