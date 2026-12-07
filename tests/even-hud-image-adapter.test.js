import test from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '../app/node_modules/@napi-rs/canvas/index.js';

import {
  ImageContainerProperty,
  ImageRawDataUpdate,
} from '../app/node_modules/@evenrealities/even_hub_sdk/dist/index.js';
import {
  EVEN_HUD_IMAGE_CONTAINER,
  EvenHudImageAdapter,
  EvenHudImageErrorCode,
  EvenHudImageState,
} from '../app/src/hud/even-hud-image-adapter.js';
import {
  HudRouteImageMode,
  readHudRouteImageMode,
  readHudRouteImageTestConfirmed,
  writeHudRouteImageMode,
  writeHudRouteImageTestConfirmed,
} from '../app/src/hud/image-feature.js';
import { renderHudImageTestFrame } from '../app/src/hud/bitmap-renderer.js';

const VALID_PIXELS = new Uint8ClampedArray(288 * 144 * 4).fill(255);

function bitmap(signature = 'frame-1') {
  return Object.freeze({ width: 288, height: 144, pixels: VALID_PIXELS, signature });
}

function createHarness({
  enabled = true,
  connected = true,
  rebuildResult = true,
  imageResult = 0,
  bridgeOverrides = {},
} = {}) {
  const calls = [];
  const bridge = {
    rebuildPageContainer: async payload => {
      calls.push(['bridge-rebuild', payload]);
      return rebuildResult;
    },
    updateImageRawData: async payload => {
      calls.push(['image', payload]);
      return imageResult;
    },
    ...bridgeOverrides,
  };
  const adapter = new EvenHudImageAdapter({
    bridge,
    enabled,
    connected,
    rebuildWithImage: async (textModel, container) => {
      calls.push(['with-image', textModel, container]);
      return rebuildResult;
    },
    rebuildTextOnly: async () => {
      calls.push(['text-only']);
      return true;
    },
  });
  return { adapter, bridge, calls };
}

test('锁定 SDK 契约：使用既有 2101、288×144 ImageContainerProperty 和 Gray8 字节', async () => {
  const { adapter, calls } = createHarness();
  const capability = adapter.probeCapabilities();
  assert.equal(capability.supported, true);
  assert.deepEqual(capability.sdkContract, {
    imageData: 'gray8-uint8array',
    updateResult: 'ImageRawDataUpdateResult',
    width: 288,
    height: 144,
    rawByteLength: 41_472,
  });

  const result = await adapter.initialize({ textModel: { signature: 'text' }, testBitmap: bitmap() });
  assert.equal(result.ok, true);
  assert.equal(adapter.state, EvenHudImageState.ACTIVE);
  const createCall = calls.find(([type]) => type === 'with-image');
  assert.ok(createCall[2] instanceof ImageContainerProperty);
  assert.deepEqual(ImageContainerProperty.toJson(createCall[2]), {
    xPosition: 0,
    yPosition: 72,
    width: 288,
    height: 144,
    containerID: 2101,
    containerName: 'nav-route-image',
  });
  const imageCall = calls.find(([type]) => type === 'image')[1];
  assert.ok(imageCall instanceof ImageRawDataUpdate);
  assert.equal(imageCall.containerID, EVEN_HUD_IMAGE_CONTAINER.id);
  assert.equal(imageCall.containerName, EVEN_HUD_IMAGE_CONTAINER.name);
  assert.ok(imageCall.imageData instanceof Uint8Array);
  assert.equal(imageCall.imageData.byteLength, 41_472);
  assert.deepEqual([...new Set(imageCall.imageData)], [255]);
  assert.equal(ImageRawDataUpdate.toJson(imageCall).compressMode, 2);
});

test('固定测试帧转换为长度准确且含四个灰阶的 Gray8', async () => {
  const { adapter, calls } = createHarness();
  const testBitmap = renderHudImageTestFrame({
    canvasFactory: (width, height) => createCanvas(width, height),
  });
  assert.equal((await adapter.initialize({ textModel: {}, testBitmap })).ok, true);
  const imageData = calls.find(([type]) => type === 'image')[1].imageData;
  assert.equal(imageData.byteLength, 41_472);
  assert.deepEqual([...new Set(imageData)].sort((left, right) => left - right), [0, 85, 170, 255]);
});

test('初始化幂等、相同帧去重且图像更新严格串行', async () => {
  const { adapter, calls } = createHarness();
  assert.equal((await adapter.initialize({ textModel: {}, testBitmap: bitmap('test') })).ok, true);
  assert.equal((await adapter.initialize({ textModel: {}, testBitmap: bitmap('test') })).repeated, true);
  const firstUpdate = await adapter.update(bitmap('dynamic'));
  const duplicate = await adapter.update(bitmap('dynamic'));
  assert.equal(firstUpdate.ok, true);
  assert.equal(duplicate.skipped, true);
  assert.equal(calls.filter(([type]) => type === 'with-image').length, 1);
  assert.equal(calls.filter(([type]) => type === 'image').length, 2);
});

test('feature flag 默认关闭，支持 off/test/dynamic 且存储失败安全回退', () => {
  const values = new Map();
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
  };
  assert.equal(readHudRouteImageMode(storage), HudRouteImageMode.OFF);
  assert.equal(writeHudRouteImageMode(HudRouteImageMode.TEST, storage), HudRouteImageMode.TEST);
  assert.equal(readHudRouteImageMode(storage), HudRouteImageMode.TEST);
  assert.equal(writeHudRouteImageMode(HudRouteImageMode.DYNAMIC, storage), HudRouteImageMode.DYNAMIC);
  assert.equal(writeHudRouteImageMode('invalid', storage), HudRouteImageMode.OFF);
  assert.equal(readHudRouteImageMode({ getItem: () => { throw new Error('blocked'); } }), HudRouteImageMode.OFF);
  assert.equal(readHudRouteImageTestConfirmed(storage), false);
  assert.equal(writeHudRouteImageTestConfirmed(true, storage), true);
  assert.equal(readHudRouteImageTestConfirmed(storage), true);
});

test('能力探测区分 feature、bridge 和方法缺失，不发送图片', () => {
  const disabled = createHarness({ enabled: false }).adapter.probeCapabilities();
  assert.equal(disabled.supported, false);
  assert.ok(disabled.reasons.includes(EvenHudImageErrorCode.FEATURE_DISABLED));

  const missingBridge = new EvenHudImageAdapter({ enabled: true }).probeCapabilities();
  assert.equal(missingBridge.supported, false);
  assert.ok(missingBridge.reasons.includes(EvenHudImageErrorCode.BRIDGE_UNAVAILABLE));
  assert.ok(missingBridge.reasons.includes(EvenHudImageErrorCode.CAPABILITY_UNAVAILABLE));

  const notReady = createHarness({
    bridgeOverrides: { _ready: false },
  }).adapter.probeCapabilities();
  assert.equal(notReady.supported, false);
  assert.ok(notReady.reasons.includes(EvenHudImageErrorCode.BRIDGE_NOT_READY));
});

test('G2 未连接和 bridge 未就绪分别返回错误，文字 HUD 不被关闭', async () => {
  const disconnected = createHarness({ connected: false });
  const init = await disconnected.adapter.initialize({ textModel: {}, testBitmap: bitmap() });
  assert.equal(init.error.code, EvenHudImageErrorCode.GLASSES_DISCONNECTED);
  assert.equal(disconnected.calls.length, 0);

  const ready = createHarness();
  const update = await ready.adapter.update(bitmap());
  assert.equal(update.error.code, EvenHudImageErrorCode.BRIDGE_NOT_READY);
  assert.equal(ready.calls.length, 0);
});

test('容器创建失败关闭骨架并重建纯文字布局', async () => {
  const { adapter, calls } = createHarness({ rebuildResult: false });
  const result = await adapter.initialize({ textModel: {}, testBitmap: bitmap() });
  assert.equal(result.error.code, EvenHudImageErrorCode.CONTAINER_CREATE_FAILED);
  assert.equal(adapter.state, EvenHudImageState.DISABLED);
  assert.equal(calls.some(([type]) => type === 'text-only'), true);
  assert.equal(calls.some(([type]) => type === 'image'), false);
});

test('raw data 尺寸/格式错误不调用 updateImageRawData 并回退文字 HUD', async () => {
  const { adapter, calls } = createHarness();
  const result = await adapter.initialize({ textModel: {}, testBitmap: bitmap() });
  assert.equal(result.ok, true);

  const invalid = await adapter.update({ width: 576, height: 288, signature: 'wrong' });
  assert.equal(invalid.error.code, EvenHudImageErrorCode.INVALID_IMAGE_DATA);
  assert.equal(adapter.state, EvenHudImageState.DISABLED);
  assert.equal(calls.filter(([type]) => type === 'image').length, 1);
  assert.equal(calls.some(([type]) => type === 'text-only'), true);
});

test('RGBA 长度错误或不是四级灰度时不进入 bridge', async () => {
  const cases = [
    new Uint8ClampedArray(10),
    (() => {
      const pixels = VALID_PIXELS.slice();
      pixels[0] = 17;
      return pixels;
    })(),
  ];
  for (const pixels of cases) {
    const { adapter, calls } = createHarness();
    const result = await adapter.initialize({
      textModel: {},
      testBitmap: { width: 288, height: 144, pixels, signature: 'invalid-rgba' },
    });
    assert.equal(result.error.code, EvenHudImageErrorCode.INVALID_IMAGE_DATA);
    assert.equal(calls.some(([type]) => type === 'image'), false);
    assert.equal(calls.some(([type]) => type === 'text-only'), true);
  }
});

for (const [rawResult, expectedCode] of [
  [1, EvenHudImageErrorCode.IMAGE_EXCEPTION],
  [2, EvenHudImageErrorCode.IMAGE_SIZE_INVALID],
  [3, EvenHudImageErrorCode.SEND_FAILED],
  ['imageToGray4Failed', EvenHudImageErrorCode.IMAGE_TO_GRAY4_FAILED],
]) {
  test(`SDK 图片返回 ${rawResult} 翻译为 ${expectedCode} 并回退文字 HUD`, async () => {
    const { adapter, calls } = createHarness({ imageResult: rawResult });
    const result = await adapter.initialize({ textModel: {}, testBitmap: bitmap() });
    assert.equal(result.error.code, expectedCode);
    assert.equal(adapter.state, EvenHudImageState.DISABLED);
    assert.equal(calls.some(([type]) => type === 'text-only'), true);
  });
}

test('bridge 抛出断连错误、销毁后更新和重复销毁均安全', async () => {
  const harness = createHarness({
    bridgeOverrides: {
      updateImageRawData: async () => { throw new Error('device disconnected'); },
    },
  });
  const failed = await harness.adapter.initialize({ textModel: {}, testBitmap: bitmap() });
  assert.equal(failed.error.code, EvenHudImageErrorCode.GLASSES_DISCONNECTED);

  const second = createHarness();
  await second.adapter.initialize({ textModel: {}, testBitmap: bitmap() });
  assert.equal((await second.adapter.destroy()).ok, true);
  assert.equal((await second.adapter.destroy()).repeated, true);
  const afterDestroy = await second.adapter.update(bitmap('after'));
  assert.equal(afterDestroy.error.code, EvenHudImageErrorCode.DESTROYED);
  assert.equal(second.adapter.state, EvenHudImageState.DESTROYED);
});
