import assert from 'node:assert/strict';
import test from 'node:test';

import { Maneuver, createRoute, createStep } from '../app/src/amap/route-model.js';
import { EvenHubHudRenderer } from '../app/src/hud/even-hub-renderer.js';
import {
  MANEUVER_PRESENTATION,
  formatCurrentStep,
  formatHudDistance,
  formatNextStep,
} from '../app/src/hud/formatter.js';
import { MOCK_HUD_SCENARIOS } from '../app/src/hud/mock-scenarios.js';
import { HudViewModel } from '../app/src/hud/view-model.js';
import { NavigationState } from '../app/src/navigation/constants.js';

function step(maneuver, overrides = {}) {
  return createStep({
    index: 0,
    instruction: '请按路线继续步行',
    orientation: '',
    roadName: '人民路',
    distanceM: 120,
    durationS: 90,
    action: '',
    assistantAction: '',
    walkType: '',
    maneuver,
    polyline: [],
    start: null,
    end: null,
    ...overrides,
  });
}

function route(currentStep, nextStep = null) {
  const steps = [currentStep, nextStep].filter(Boolean);
  return createRoute({
    totalDistanceM: 1_800,
    totalDurationS: 1_440,
    polyline: [],
    steps,
  });
}

function snapshot(currentStep, overrides = {}) {
  return {
    state: NavigationState.NAVIGATING,
    stepIndex: 0,
    currentStep,
    nextStep: null,
    distanceToManeuverM: 120,
    distanceRemainingM: 1_800,
    routeDistanceM: 1_800,
    offRouteDistanceM: 0,
    rerouteNeeded: false,
    arrived: false,
    diagnostics: {},
    ...overrides,
  };
}

test('所有 Maneuver 均有非空箭头和中文动作降级', () => {
  assert.deepEqual(Object.keys(MANEUVER_PRESENTATION).sort(), Object.values(Maneuver).sort());
  for (const maneuver of Object.values(Maneuver)) {
    assert.ok(MANEUVER_PRESENTATION[maneuver].arrow);
    assert.ok(MANEUVER_PRESENTATION[maneuver].action);
    assert.ok(formatCurrentStep(step(maneuver)));
  }
});

test('距离边界：0/9/10/999/1000m', () => {
  assert.equal(formatHudDistance(0), '0m');
  assert.equal(formatHudDistance(9), '9m');
  assert.equal(formatHudDistance(10), '10m');
  assert.equal(formatHudDistance(999), '999m');
  assert.equal(formatHudDistance(1_000), '1.0km');
});

test('空道路名回退到 instruction，未知动作不崩溃', () => {
  assert.equal(formatCurrentStep(step(Maneuver.RIGHT, {
    roadName: '',
    instruction: '向右转后继续步行',
  })), '向右转后继续步行');
  assert.equal(formatCurrentStep(step('unexpected', {
    roadName: '',
    instruction: '',
  })), '继续步行');
  assert.equal(formatCurrentStep(step(Maneuver.UNKNOWN, {
    roadName: '人民路',
    instruction: '穿过广场后继续向前',
  })), '穿过广场后继续向前');
});

test('直行道路使用自然中文顺序', () => {
  assert.equal(formatCurrentStep(step(Maneuver.STRAIGHT, { roadName: '中山路' })), '沿中山路直行');
});

test('超长中文优先截断 instruction/道路名且保留可读语义', () => {
  const text = formatCurrentStep(step(Maneuver.RIGHT, {
    roadName: '中华人民共和国广东省深圳市福田区超长测试人民大道',
  }));
  assert.ok(Array.from(text).length <= 16);
  assert.match(text, /^右转进入/);
  assert.match(text, /…$/);
});

test('下一步为空时 HudViewModel 回退为剩余距离与预计时间', () => {
  const current = step(Maneuver.STRAIGHT);
  const model = HudViewModel.fromSnapshot(snapshot(current), { route: route(current) });
  assert.equal(model.nextText, '剩余 1.8km · 约24分钟');
});

test('下一步格式化包含箭头与道路名', () => {
  assert.equal(formatNextStep(step(Maneuver.LEFT, { roadName: '建设路' })), '下一步 ← 建设路');
});

test('重算状态固定显示正在重新规划', () => {
  const current = step(Maneuver.RIGHT);
  const model = HudViewModel.fromSnapshot(snapshot(current, {
    state: NavigationState.REROUTING,
  }), { route: route(current) });
  assert.equal(model.mode, 'rerouting');
  assert.equal(model.currentText, '正在重新规划…');
});

test('到达状态显示目的地且控制长度', () => {
  const current = step(Maneuver.ARRIVE);
  const model = HudViewModel.fromSnapshot(snapshot(current, {
    state: NavigationState.ARRIVED,
    arrived: true,
  }), {
    route: route(current),
    destinationName: '深圳市福田区中华人民共和国超长目的地名称',
  });
  assert.equal(model.mode, 'arrived');
  assert.equal(model.currentText, '✓ 已到达');
  assert.ok(Array.from(model.nextText).length <= 18);
});

test('API 错误转换为脱离业务算法的 HUD 错误模型', () => {
  const model = HudViewModel.error('高德路线服务暂时不可用');
  assert.equal(model.mode, 'error');
  assert.equal(model.distanceText, '请查看手机');
  assert.match(model.nextText, /高德路线服务/);
});

test('六个 mock HUD 场景可切换且 signature 唯一', () => {
  assert.deepEqual(Object.keys(MOCK_HUD_SCENARIOS), [
    'straight', 'right-turn', 'left-turn', 'rerouting', 'arrived', 'error',
  ]);
  const signatures = Object.values(MOCK_HUD_SCENARIOS).map(item => item.model.signature);
  assert.equal(new Set(signatures).size, 6);
});

test('EvenHubHudRenderer 只发送变化内容，避免 2Hz 重复刷新', async () => {
  const calls = [];
  const bridge = {
    rebuildPageContainer: async payload => { calls.push(['rebuild', payload]); return true; },
    updateImageRawData: async payload => { calls.push(['image', payload]); return 0; },
    textContainerUpgrade: async payload => { calls.push(['text', payload]); return true; },
  };
  const renderer = new EvenHubHudRenderer({ bridge, bitmapFactory: key => `bitmap-${key}` });
  const first = MOCK_HUD_SCENARIOS['right-turn'].model;
  const changed = Object.freeze({ ...first, distanceText: '119m', signature: `${first.signature}-changed` });

  assert.equal(await renderer.enter(first), true);
  assert.equal(await renderer.update(first), false);
  assert.equal(await renderer.update(changed), true);

  assert.equal(calls.filter(([type]) => type === 'rebuild').length, 1);
  assert.equal(calls.filter(([type]) => type === 'image').length, 1);
  assert.equal(calls.filter(([type]) => type === 'text').length, 1);
  assert.equal(calls.at(-1)[1].content, '119m');
});

test('路线图像容器与三个原生文字容器共存，关闭后原子回退旧文字布局', async () => {
  const calls = [];
  const bridge = {
    rebuildPageContainer: async payload => { calls.push(['rebuild', payload]); return true; },
    updateImageRawData: async payload => { calls.push(['image', payload]); return 0; },
    textContainerUpgrade: async payload => { calls.push(['text', payload]); return true; },
  };
  const renderer = new EvenHubHudRenderer({ bridge, bitmapFactory: key => `bitmap-${key}` });
  const adapter = renderer.createImageAdapter({
    enabled: true,
    connected: true,
  });
  const model = MOCK_HUD_SCENARIOS['right-turn'].model;
  const initialized = await adapter.initialize({
    textModel: model,
    testBitmap: {
      width: 288,
      height: 144,
      pixels: new Uint8ClampedArray(288 * 144 * 4).fill(255),
      signature: 'fixed-test',
    },
  });
  assert.equal(initialized.ok, true);
  const imageLayout = calls.find(([type]) => type === 'rebuild')[1];
  assert.equal(imageLayout.containerTotalNum, 4);
  assert.equal(imageLayout.textObject.length, 3);
  assert.equal(imageLayout.imageObject[0].containerName, 'nav-route-image');
  assert.equal(imageLayout.imageObject[0].yPosition, 72);

  await adapter.disable();
  const fallbackLayout = calls.filter(([type]) => type === 'rebuild').at(-1)[1];
  assert.equal(fallbackLayout.containerTotalNum, 4);
  assert.equal(fallbackLayout.textObject.length, 3);
  assert.equal(fallbackLayout.imageObject[0].containerName, 'nav-arrow');
  assert.equal(renderer.routeImageActive, false);
});
