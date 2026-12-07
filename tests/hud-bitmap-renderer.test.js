import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { createCanvas } from '../app/node_modules/@napi-rs/canvas/index.js';

import {
  HudBitmapRenderGate,
  encodeHudBitmapPng,
  renderHudBitmap,
  renderHudImageTestFrame,
  renderHudRouteLayerBitmap,
} from '../app/src/hud/bitmap-renderer.js';
import { loadHudBitmapFixtures, buildHudBitmapFixture } from '../app/tools/hud-bitmap-fixtures.mjs';

const canvasFactory = (width, height) => createCanvas(width, height);
const expectedSnapshotUrl = new URL(
  '../docs/evidence/v0.1.2/hud-bitmap/test-results/pixel-snapshots.json',
  import.meta.url,
);

test('固定 fixture 生成 576×288 四级灰度 PNG，像素摘要与快照一致', async () => {
  const scenarios = await loadHudBitmapFixtures();
  const expected = JSON.parse(await readFile(expectedSnapshotUrl, 'utf8'));
  assert.deepEqual(
    scenarios.map(scenario => scenario.id),
    ['straight', 'left-turn', 'right-turn', 'curve', 'uturn', 'long-chinese', 'no-next-step'],
  );

  for (const scenario of scenarios) {
    const fixture = buildHudBitmapFixture(scenario);
    const rendered = renderHudBitmap(fixture.frame, { canvasFactory });
    const png = await encodeHudBitmapPng(rendered);
    const expectedSnapshot = expected.snapshots.find(snapshot => snapshot.id === scenario.id);

    assert.equal(rendered.width, 576, scenario.id);
    assert.equal(rendered.height, 288, scenario.id);
    assert.equal(rendered.rawRgbaByteLength, 663_552, scenario.id);
    assert.equal(rendered.gray8ByteLength, 165_888, scenario.id);
    assert.equal(rendered.gray4ByteLength, 82_944, scenario.id);
    assert.ok(expectedSnapshot, scenario.id);
    assert.equal(sha256(rendered.pixels), expectedSnapshot.rgbaSha256, scenario.id);
    assert.equal(sha256(png), expectedSnapshot.pngSha256, scenario.id);
    assert.deepEqual(uniqueGrayLevels(rendered.pixels), [0, 85, 170, 255], scenario.id);
  }
});

test('位图帧只来自 HudRouteModel/归一化几何，并限制中文层级', async () => {
  const scenarios = await loadHudBitmapFixtures();
  const longChinese = buildHudBitmapFixture(scenarios.find(scenario => scenario.id === 'long-chinese'));
  const noNext = buildHudBitmapFixture(scenarios.find(scenario => scenario.id === 'no-next-step'));

  assert.ok(Array.from(longChinese.frame.currentInstruction).length <= 20);
  assert.ok(Array.from(longChinese.frame.nextInstruction).length <= 19);
  assert.match(longChinese.frame.nextInstruction, /^下一步/);
  assert.equal(noNext.frame.nextInstruction, '');
  assert.throws(
    () => renderHudBitmap({ routePath: [], currentMarker: {} }, { canvasFactory }),
    /归一化 HudBitmapFrame/,
  );
});

test('内容签名去重和 500ms 节流阻止 location 回调无条件重绘', async () => {
  const scenarios = await loadHudBitmapFixtures();
  const straight = buildHudBitmapFixture(scenarios.find(scenario => scenario.id === 'straight')).frame;
  const left = buildHudBitmapFixture(scenarios.find(scenario => scenario.id === 'left-turn')).frame;
  let nowMs = 0;
  const gate = new HudBitmapRenderGate({ now: () => nowMs });

  assert.equal(gate.renderIfNeeded(straight, { canvasFactory }).rendered, true);
  nowMs = 100;
  assert.deepEqual(
    gate.renderIfNeeded(straight, { canvasFactory }),
    { rendered: false, reason: 'unchanged', bitmap: null },
  );
  assert.deepEqual(
    gate.renderIfNeeded(left, { canvasFactory }),
    { rendered: false, reason: 'throttled', bitmap: null },
  );
  nowMs = 500;
  assert.equal(gate.renderIfNeeded(left, { canvasFactory }).rendered, true);
});

test('SDK 图像固定测试帧和动态路线层稳定输出 288×144 四级灰度', async () => {
  const scenarios = await loadHudBitmapFixtures();
  const frame = buildHudBitmapFixture(
    scenarios.find(scenario => scenario.id === 'left-turn'),
  ).frame;
  for (const rendered of [
    renderHudImageTestFrame({ canvasFactory }),
    renderHudRouteLayerBitmap(frame, { canvasFactory }),
  ]) {
    assert.equal(rendered.width, 288);
    assert.equal(rendered.height, 144);
    assert.equal(rendered.rawRgbaByteLength, 288 * 144 * 4);
    assert.deepEqual(uniqueGrayLevels(rendered.pixels), [0, 85, 170, 255]);
    const png = await encodeHudBitmapPng(rendered);
    assert.deepEqual(Array.from(png.subarray(0, 8)), [137, 80, 78, 71, 13, 10, 26, 10]);
  }
});

test('SDK 路线层使用同一签名门控，不先绘制完整 576×288 预览', async () => {
  const scenarios = await loadHudBitmapFixtures();
  const straight = buildHudBitmapFixture(scenarios.find(scenario => scenario.id === 'straight')).frame;
  const left = buildHudBitmapFixture(scenarios.find(scenario => scenario.id === 'left-turn')).frame;
  const gate = new HudBitmapRenderGate({ minimumFrameIntervalMs: 500 });
  assert.deepEqual(gate.acceptIfNeeded(straight, { nowMs: 0 }), { accepted: true, reason: 'changed' });
  assert.deepEqual(gate.acceptIfNeeded(straight, { nowMs: 100 }), { accepted: false, reason: 'unchanged' });
  assert.deepEqual(gate.acceptIfNeeded(left, { nowMs: 100 }), { accepted: false, reason: 'throttled' });
  assert.deepEqual(gate.acceptIfNeeded(left, { nowMs: 500 }), { accepted: true, reason: 'changed' });
});

function uniqueGrayLevels(pixels) {
  const values = new Set();
  for (let index = 0; index < pixels.length; index += 4) {
    assert.equal(pixels[index], pixels[index + 1]);
    assert.equal(pixels[index], pixels[index + 2]);
    assert.equal(pixels[index + 3], 255);
    values.add(pixels[index]);
  }
  return [...values].sort((left, right) => left - right);
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}
