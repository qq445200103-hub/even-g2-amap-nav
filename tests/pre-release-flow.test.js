import assert from 'node:assert/strict';
import test from 'node:test';

import { AMapPlaceClient } from '../app/src/amap/place-client.js';
import { KeyProvider } from '../app/src/amap/key-provider.js';
import { runScenario } from '../app/tools/walk-simulator.mjs';
import { locationErrorMessage } from '../app/src/ui/error-messages.js';

test('完整链路 normal-turns：fixture→parser→tracker→HUD→SDK mock', async () => {
  const result = await runScenario('normal-turns');
  const stepSequence = [...new Set(result.frames.map(frame => frame.stepIndex))];
  assert.deepEqual(stepSequence, [0, 1, 2]);
  assert.ok(result.frames[1].distanceToManeuverM < result.frames[0].distanceToManeuverM);
  assert.match(result.frames[0].hud.currentText, /测试一路/);
  assert.match(result.frames[0].hud.nextText, /测试二路/);
  assert.match(result.frames.at(-1).hud.currentText, /测试三路/);
  assert.equal(result.bridgeCalls[0].type, 'rebuild');
  assert.ok(result.bridgeCalls.some(call => call.type === 'text'));
});

test('完整链路 off-route：31m 超过5秒只重算一次并替换路线', async () => {
  const result = await runScenario('off-route-then-reroute');
  assert.equal(result.frames[2].rerouteNeeded, false);
  assert.ok(result.frames[2].offRouteDurationMs < 5_000);
  assert.equal(result.frames[3].rerouteNeeded, true);
  assert.ok(result.frames[3].offRouteDurationMs > 5_000);
  assert.equal(result.rerouteCalls, 1);
  assert.equal(result.tracker.getSnapshot().diagnostics.routeVersion, 2);
  assert.match(result.tracker.route.steps[0].roadName, /重算连接路/);
});

test('完整链路 arrival：到达持续5秒后停止消费后续位置', async () => {
  const result = await runScenario('arrival');
  const beforeArrival = result.frames.at(-2);
  const arrived = result.frames.at(-1);
  assert.equal(beforeArrival.arrived, true);
  assert.equal(beforeArrival.hud.mode, 'arrived');
  assert.equal(arrived.arrived, true);
  assert.equal(arrived.stepIndex, beforeArrival.stepIndex);
  assert.equal(arrived.hud.signature, beforeArrival.hud.signature);
  assert.equal(arrived.sdkCallCount, beforeArrival.sdkCallCount);
});

test('定位拒绝、Key 缺失和 API 错误均不进入完整请求链', async t => {
  await t.test('定位拒绝', () => {
    assert.match(locationErrorMessage({ code: 1 }), /系统定位未授权/);
  });
  await t.test('Key 缺失', async () => {
    let calls = 0;
    const client = new AMapPlaceClient({
      keyProvider: new KeyProvider({ storage: null }),
      fetchImpl: async () => { calls += 1; },
    });
    await assert.rejects(() => client.search('测试地点'), /未配置/);
    assert.equal(calls, 0);
  });
  await t.test('API 错误', async () => {
    const client = new AMapPlaceClient({
      keyProvider: new KeyProvider({ envKey: 'test-placeholder', storage: null }),
      fetchImpl: async () => ({ ok: true, json: async () => ({ status: '0', infocode: '10001' }) }),
    });
    await assert.rejects(() => client.search('测试地点'), /Key 无效/);
  });
});

test('断网后同一客户端恢复可重试成功', async () => {
  let calls = 0;
  const client = new AMapPlaceClient({
    keyProvider: new KeyProvider({ envKey: 'test-placeholder', storage: null }),
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) throw new Error('offline');
      return {
        ok: true,
        json: async () => ({
          status: '1',
          pois: [{ name: '测试终点', address: '人工测试区域', id: 'synthetic', location: '120.001200,30.000540' }],
        }),
      };
    },
  });
  await assert.rejects(() => client.search('测试终点'), /网络连接失败/);
  const places = await client.search('测试终点');
  assert.equal(places.length, 1);
  assert.equal(calls, 2);
});
