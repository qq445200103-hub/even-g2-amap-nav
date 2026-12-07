import assert from 'node:assert/strict';
import test from 'node:test';

import { createGcj02Coordinate, createWgs84Coordinate } from '../app/src/geo/coordinate.js';
import { createRoute, createStep, Maneuver } from '../app/src/amap/route-model.js';
import { NavigationState } from '../app/src/navigation/constants.js';
import { RerouteController } from '../app/src/navigation/reroute-controller.js';
import { createPosition, RouteTracker } from '../app/src/navigation/route-tracker.js';

const ORIGIN = Object.freeze({ lng: 116.397, lat: 39.908 });

function point(eastM, northM) {
  const lat = ORIGIN.lat + northM / 111_320;
  const lng = ORIGIN.lng + eastM / (111_320 * Math.cos(ORIGIN.lat * Math.PI / 180));
  return createGcj02Coordinate(lng, lat);
}

function position(eastM, northM, timestamp, accuracyM = 5) {
  const coordinate = point(eastM, northM);
  return createPosition({ ...coordinate, timestamp, accuracyM });
}

function step(index, polyline, instruction = `第 ${index + 1} 段`) {
  return createStep({
    index,
    instruction,
    orientation: '',
    roadName: '',
    distanceM: Math.max(0, (polyline.length - 1) * 50),
    durationS: 30,
    action: '',
    assistantAction: '',
    walkType: '',
    maneuver: Maneuver.STRAIGHT,
    polyline,
    start: polyline[0],
    end: polyline.at(-1),
  });
}

function routeFromSteps(steps) {
  const polyline = [];
  for (const routeStep of steps) {
    for (const coordinate of routeStep.polyline) {
      if (polyline.at(-1)?.lng !== coordinate.lng || polyline.at(-1)?.lat !== coordinate.lat) {
        polyline.push(coordinate);
      }
    }
  }
  return createRoute({
    totalDistanceM: steps.reduce((sum, item) => sum + item.distanceM, 0),
    totalDurationS: steps.reduce((sum, item) => sum + item.durationS, 0),
    polyline,
    steps,
  });
}

function straightRoute() {
  return routeFromSteps([step(0, [point(0, 0), point(50, 0), point(100, 0)], '直行')]);
}

function turnRoute(direction = 'left') {
  const north = direction === 'left' ? 1 : -1;
  return routeFromSteps([
    step(0, [point(0, 0), point(50, 0)], '向东直行'),
    step(1, [point(50, 0), point(50, north * 50)], direction === 'left' ? '左转' : '右转'),
  ]);
}

function createOffRouteTrigger(tracker) {
  tracker.update(position(20, 31, 0));
  return tracker.update(position(20, 31, 5_100));
}

test('正常直行：沿路线进度前进且剩余距离下降', () => {
  const tracker = new RouteTracker(straightRoute());
  const first = tracker.update(position(10, 0, 0));
  const second = tracker.update(position(40, 0, 1_000));

  assert.equal(second.state, NavigationState.NAVIGATING);
  assert.equal(second.stepIndex, 0);
  assert.ok(second.distanceRemainingM < first.distanceRemainingM);
  assert.ok(second.offRouteDistanceM < 0.2);
});

test('Position 拒绝未转换的 WGS84，防止坐标系混用', () => {
  const wgs84 = createWgs84Coordinate(116.397, 39.908);
  assert.throws(
    () => createPosition({ ...wgs84, timestamp: 0, accuracyM: 5 }),
    /GCJ-02/
  );
});

for (const direction of ['left', 'right']) {
  test(`${direction === 'left' ? '左' : '右'}转：动作点与下一 step 连续匹配后推进`, () => {
    const tracker = new RouteTracker(turnRoute(direction));
    const north = direction === 'left' ? 1 : -1;
    tracker.update(position(45, 0, 0));
    const pending = tracker.update(position(50, north * 3, 1_000));
    const advanced = tracker.update(position(50, north * 6, 2_000));

    assert.equal(pending.stepIndex, 0);
    assert.equal(advanced.stepIndex, 1);
    assert.equal(advanced.nextStep, null);
  });
}

test('路口 GPS 抖动不会让 step 前后反复切换', () => {
  const tracker = new RouteTracker(turnRoute('left'));
  tracker.update(position(50, 3, 0));
  assert.equal(tracker.update(position(50, 6, 1_000)).stepIndex, 1);
  assert.equal(tracker.update(position(49, -1, 2_000)).stepIndex, 1);
  assert.equal(tracker.update(position(50, 5, 3_000)).stepIndex, 1);
});

test('平行道路更近于下一 step 时，不满足当前 step 动作点条件就不提前跳转', () => {
  const parallel = routeFromSteps([
    step(0, [point(0, 0), point(100, 0)], '当前道路'),
    step(1, [point(100, 15), point(0, 15)], '平行道路'),
  ]);
  const tracker = new RouteTracker(parallel);

  tracker.update(position(40, 14, 0));
  const snapshot = tracker.update(position(42, 14, 1_000));
  assert.equal(snapshot.stepIndex, 0);
  assert.equal(snapshot.diagnostics.atOrPastManeuver, false);
  assert.ok(snapshot.diagnostics.acceptedRouteProgressM < 50);
});

test('小幅 GPS 回跳受容忍且不会把总体进度大幅倒退', () => {
  const tracker = new RouteTracker(straightRoute(), { progressRollbackToleranceM: 8 });
  tracker.update(position(60, 0, 0));
  const snapshot = tracker.update(position(40, 0, 1_000));
  assert.ok(snapshot.diagnostics.acceptedRouteProgressM >= 51.5);
  assert.ok(snapshot.diagnostics.maxRouteProgressM >= 59.5);
});

test('距路线 29m 不判定偏航', () => {
  const tracker = new RouteTracker(straightRoute());
  tracker.update(position(20, 29, 0));
  const snapshot = tracker.update(position(20, 29, 10_000));
  assert.equal(snapshot.rerouteNeeded, false);
  assert.equal(snapshot.diagnostics.offRouteStartedAt, null);
});

test('距路线 31m 持续 4.9 秒不重算', () => {
  const tracker = new RouteTracker(straightRoute());
  tracker.update(position(20, 31, 0));
  const snapshot = tracker.update(position(20, 31, 4_900));
  assert.equal(snapshot.rerouteNeeded, false);
});

test('距路线 31m 持续 5.1 秒只触发一次重算', () => {
  const tracker = new RouteTracker(straightRoute());
  tracker.update(position(20, 31, 0));
  assert.equal(tracker.update(position(20, 31, 5_100)).rerouteNeeded, true);
  assert.equal(tracker.update(position(20, 31, 6_000)).rerouteNeeded, true);
  assert.equal(tracker.update(position(20, 31, 12_000)).diagnostics.offRouteExcursionId, 1);
});

test('回到路线立即清零，下一次持续偏航可以重新触发', () => {
  const tracker = new RouteTracker(straightRoute());
  assert.equal(createOffRouteTrigger(tracker).rerouteNeeded, true);
  const recovered = tracker.update(position(20, 0, 6_000));
  assert.equal(recovered.diagnostics.offRouteStartedAt, null);

  tracker.update(position(20, 31, 7_000));
  assert.equal(tracker.update(position(20, 31, 11_900)).rerouteNeeded, false);
  assert.equal(tracker.update(position(20, 31, 12_100)).rerouteNeeded, true);
});

test('低精度 GPS 不累积偏航时间并写入 diagnostics', () => {
  const tracker = new RouteTracker(straightRoute());
  tracker.update(position(20, 31, 0, 100));
  const poor = tracker.update(position(20, 31, 10_000, 100));
  assert.equal(poor.rerouteNeeded, false);
  assert.equal(poor.diagnostics.offRouteTimerPausedForPoorAccuracy, true);
  assert.equal(poor.diagnostics.offRouteStartedAt, null);

  tracker.update(position(20, 31, 11_000, 5));
  assert.equal(tracker.update(position(20, 31, 16_100, 5)).rerouteNeeded, true);
});

test('重算在途请求去重，成功后原子替换 Route 并重置状态', async () => {
  const tracker = new RouteTracker(straightRoute());
  const trigger = createOffRouteTrigger(tracker);
  let resolveRequest;
  let calls = 0;
  const replacement = turnRoute('right');
  const controller = new RerouteController({
    tracker,
    requestRoute: () => {
      calls += 1;
      return new Promise(resolve => { resolveRequest = resolve; });
    },
  });

  const first = controller.handleSnapshot(trigger, { origin: position(20, 31, 5_100) });
  const second = controller.handleSnapshot(trigger, { origin: position(20, 31, 5_100) });
  assert.strictEqual(first, second);
  assert.equal(tracker.getSnapshot().state, NavigationState.REROUTING);
  assert.equal(calls, 1);

  resolveRequest(replacement);
  const result = await first;
  assert.equal(result.status, 'succeeded');
  assert.equal(result.snapshot.state, NavigationState.NAVIGATING);
  assert.equal(result.snapshot.stepIndex, 0);
  assert.equal(result.snapshot.diagnostics.routeVersion, 2);
});

test('重算失败保留可理解错误并进入冷却，避免请求风暴', async () => {
  const tracker = new RouteTracker(straightRoute());
  const trigger = createOffRouteTrigger(tracker);
  let now = 5_100;
  let calls = 0;
  const controller = new RerouteController({
    tracker,
    clock: () => now,
    cooldownMs: 10_000,
    requestRoute: async () => {
      calls += 1;
      throw new Error('服务暂时不可用?key=secret-value');
    },
  });

  const failed = await controller.handleSnapshot(trigger);
  assert.equal(failed.status, 'failed');
  assert.equal(failed.snapshot.state, NavigationState.ERROR);
  assert.match(failed.error, /重新规划失败/);
  assert.doesNotMatch(failed.error, /secret-value/);

  now = 16_000;
  const handled = await controller.handleSnapshot({ ...trigger, rerouteNeeded: true });
  assert.equal(handled.status, 'already-handled');
  assert.equal(calls, 1);
});

test('重算失败冷却期间不消费新的偏航，冷却后新偏航可触发一次', async () => {
  const tracker = new RouteTracker(straightRoute());
  const firstTrigger = createOffRouteTrigger(tracker);
  let now = 5_100;
  let calls = 0;
  const controller = new RerouteController({
    tracker,
    clock: () => now,
    cooldownMs: 10_000,
    requestRoute: async () => {
      calls += 1;
      throw new Error('服务暂时不可用');
    },
  });
  await controller.handleSnapshot(firstTrigger);

  tracker.update(position(20, 0, 6_000));
  tracker.update(position(20, 31, 7_000));
  const secondTrigger = tracker.update(position(20, 31, 12_100));
  now = 12_100;
  assert.equal((await controller.handleSnapshot(secondTrigger)).status, 'cooldown');
  assert.equal(calls, 1);

  now = 15_101;
  assert.equal((await controller.handleSnapshot(secondTrigger)).status, 'failed');
  assert.equal(calls, 2);
});

test('到达状态会取消在途重算且不再发起请求', async () => {
  const tracker = new RouteTracker(straightRoute());
  const trigger = createOffRouteTrigger(tracker);
  let observedSignal;
  const controller = new RerouteController({
    tracker,
    requestRoute: ({ signal }) => new Promise((resolve, reject) => {
      observedSignal = signal;
      signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
    }),
  });

  const reroute = controller.handleSnapshot(trigger);
  const arrivedSnapshot = Object.freeze({
    ...tracker.getSnapshot(),
    state: NavigationState.ARRIVED,
    arrived: true,
    rerouteNeeded: false,
  });
  const stopped = await controller.handleSnapshot(arrivedSnapshot);

  assert.equal(stopped.status, 'stopped');
  assert.equal(observedSignal.aborted, true);
  assert.equal((await reroute).status, 'cancelled');
});

test('最后一个 step 安全返回空 nextStep', () => {
  const tracker = new RouteTracker(straightRoute());
  const snapshot = tracker.update(position(50, 0, 0));
  assert.equal(snapshot.stepIndex, 0);
  assert.equal(snapshot.nextStep, null);
});

test('到达半径内持续 5 秒才到达，之后停止处理导航位置', () => {
  const tracker = new RouteTracker(straightRoute());
  const first = tracker.update(position(99, 0, 0));
  const early = tracker.update(position(100, 0, 4_900));
  const arrived = tracker.update(position(100, 0, 5_100));

  assert.equal(first.arrived, false);
  assert.equal(early.arrived, false);
  assert.equal(arrived.arrived, true);
  assert.equal(arrived.state, NavigationState.ARRIVED);
  assert.strictEqual(tracker.update(position(100, 100, 10_000)), arrived);
});

test('到达半径外不会启动到达持续计时', () => {
  const tracker = new RouteTracker(straightRoute());
  tracker.update(position(75, 0, 0));
  const snapshot = tracker.update(position(75, 0, 10_000));
  assert.equal(snapshot.arrived, false);
  assert.equal(snapshot.diagnostics.arrivalStartedAt, null);
});

test('手工停止后 RouteTracker 不再处理定位更新', () => {
  const tracker = new RouteTracker(straightRoute());
  tracker.update(position(10, 0, 0));
  const stopped = tracker.stop();
  assert.equal(stopped.state, NavigationState.STOPPED);
  assert.strictEqual(tracker.update(position(90, 0, 1_000)), stopped);
});
