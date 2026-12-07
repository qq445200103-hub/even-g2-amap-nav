import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { formatSafeErrorForLog } from '../app/src/amap/errors.js';
import { KeyProvider } from '../app/src/amap/key-provider.js';
import { AMapRouteParser, mapAmapManeuver } from '../app/src/amap/route-parser.js';
import { Maneuver } from '../app/src/amap/route-model.js';
import {
  AMAP_WALKING_ENDPOINT,
  AMAP_WALKING_SHOW_FIELDS,
  AMapWalkingClient
} from '../app/src/amap/walking-client.js';
import { CoordinateDatum, createGcj02Coordinate, createWgs84Coordinate } from '../app/src/geo/coordinate.js';
import { createRoutePreviewModel } from '../app/src/ui/route-preview.js';

const TEST_KEY = ['walking', 'test', 'credential'].join('-');
const FIXTURE_BASE = new URL('../test-fixtures/amap/', import.meta.url);

function keyProvider(key = TEST_KEY) {
  return new KeyProvider({ envKey: key, storage: null });
}

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return {
    ok,
    status,
    async json() {
      return body;
    }
  };
}

async function fixture(name) {
  return JSON.parse(await readFile(new URL(name, FIXTURE_BASE), 'utf8'));
}

test('步行请求参数：端点、字段、经纬度顺序、六位小数与 destination_id 正确', async () => {
  let requestedUrl;
  let requestedArgumentCount;
  const responseBody = await fixture('walking-success.min.json');
  const client = new AMapWalkingClient({
    keyProvider: keyProvider(),
    fetchImpl: async (...args) => {
      const [url] = args;
      requestedUrl = new URL(url);
      requestedArgumentCount = args.length;
      return jsonResponse(responseBody);
    }
  });

  await client.requestWalkingRoute({
    origin: createGcj02Coordinate(116.12345678, 39.87654321),
    destination: createGcj02Coordinate(116.22345678, 39.97654321),
    destinationId: 'B000TESTPOI'
  });

  assert.equal(`${requestedUrl.origin}${requestedUrl.pathname}`, AMAP_WALKING_ENDPOINT);
  assert.equal(requestedUrl.searchParams.get('origin'), '116.123457,39.876543');
  assert.equal(requestedUrl.searchParams.get('destination'), '116.223457,39.976543');
  assert.equal(requestedUrl.searchParams.get('destination_id'), 'B000TESTPOI');
  assert.equal(requestedUrl.searchParams.get('output'), 'json');
  assert.equal(requestedUrl.searchParams.get('isindoor'), '0');
  assert.equal(requestedUrl.searchParams.get('show_fields'), AMAP_WALKING_SHOW_FIELDS);
  assert.equal(requestedArgumentCount, 1, 'Even Hub 兼容路径必须使用 fetch(url)');
});

test('步行请求拒绝 WGS84 起终点，防止坐标系混用', async () => {
  const client = new AMapWalkingClient({
    keyProvider: keyProvider(),
    fetchImpl: async () => assert.fail('坐标验证失败时不应联网')
  });

  await assert.rejects(
    client.requestWalkingRoute({
      origin: createWgs84Coordinate(116.1, 39.9),
      destination: createGcj02Coordinate(116.2, 39.8)
    }),
    /坐标类型错误/
  );
});

test('缺少 Key：客户端保留可供 UI 使用的配置错误', async () => {
  const client = new AMapWalkingClient({
    keyProvider: new KeyProvider({ envKey: '', storage: null }),
    fetchImpl: async () => assert.fail('缺少 Key 时不应联网')
  });

  await assert.rejects(
    client.requestWalkingRoute({
      origin: createGcj02Coordinate(120, 30),
      destination: createGcj02Coordinate(120.002, 30.002)
    }),
    error => error.name === 'AmapConfigurationError' && /未配置/.test(error.message)
  );
});

test('单请求在途锁：第二个并发路线请求被拒绝', async () => {
  let release;
  const pending = new Promise(resolve => {
    release = async () => resolve(jsonResponse(await fixture('walking-success.min.json')));
  });
  const client = new AMapWalkingClient({ keyProvider: keyProvider(), fetchImpl: () => pending });
  const args = {
    origin: createGcj02Coordinate(120, 30),
    destination: createGcj02Coordinate(120.002, 30.002)
  };

  const first = client.requestWalkingRoute(args);
  await assert.rejects(client.requestWalkingRoute(args), error => error.code === 'IN_FLIGHT');
  await release();
  await first;
});

test('取消：主动取消当前路线请求并释放在途锁', async () => {
  const body = await fixture('walking-success.min.json');
  let calls = 0;
  const client = new AMapWalkingClient({
    keyProvider: keyProvider(),
    fetchImpl: () => {
      calls += 1;
      if (calls === 2) return Promise.resolve(jsonResponse(body));
      return new Promise(() => {});
    }
  });
  const args = {
    origin: createGcj02Coordinate(120, 30),
    destination: createGcj02Coordinate(120.002, 30.002)
  };
  const request = client.requestWalkingRoute(args);
  const requestHandled = request.catch(error => error);

  assert.equal(await client.cancelCurrentRequest(), true);
  assert.equal((await requestHandled).code, 'CANCELLED');
  await client.requestWalkingRoute(args);
  assert.equal(calls, 2);
});

test('超时：逻辑终止网络等待并给出不含 URL 的错误', async () => {
  const client = new AMapWalkingClient({
    keyProvider: keyProvider(),
    timeoutMs: 10,
    fetchImpl: () => new Promise(() => {})
  });

  await assert.rejects(
    client.requestWalkingRoute({
      origin: createGcj02Coordinate(120, 30),
      destination: createGcj02Coordinate(120.002, 30.002)
    }),
    error => error.code === 'TIMEOUT'
      && !error.message.includes('restapi.amap.com')
      && !error.message.includes(TEST_KEY)
  );
});

test('HTTP 错误：保留状态码但不暴露 URL 或 Key', async () => {
  const client = new AMapWalkingClient({
    keyProvider: keyProvider(),
    fetchImpl: async () => jsonResponse({}, { ok: false, status: 503 })
  });

  await assert.rejects(
    client.requestWalkingRoute({
      origin: createGcj02Coordinate(120, 30),
      destination: createGcj02Coordinate(120.002, 30.002)
    }),
    error => error.code === 'HTTP_ERROR'
      && error.httpStatus === 503
      && !JSON.stringify(formatSafeErrorForLog(error)).includes(TEST_KEY)
  );
});

test('高德错误脱敏：status/info/infocode 错误不泄漏 Key', async () => {
  const response = await fixture('walking-error.synthetic.json');
  response.info = `INVALID_USER_KEY ${TEST_KEY}`;
  const client = new AMapWalkingClient({
    keyProvider: keyProvider(),
    fetchImpl: async () => jsonResponse(response)
  });

  await assert.rejects(
    client.requestWalkingRoute({
      origin: createGcj02Coordinate(120, 30),
      destination: createGcj02Coordinate(120.002, 30.002)
    }),
    error => error.code === 'AMAP_ERROR'
      && error.amapInfocode === '10001'
      && !error.message.includes(TEST_KEY)
      && !error.message.includes('http')
  );
});

test('客户端拒绝空 paths 和空 steps', async t => {
  const emptyRoute = await fixture('walking-empty-route.synthetic.json');
  const emptySteps = {
    status: '1',
    info: 'OK',
    infocode: '10000',
    route: { paths: [{ distance: '1', steps: [] }] }
  };

  for (const [name, body, code] of [
    ['空 paths', emptyRoute, 'EMPTY_PATHS'],
    ['空 steps', emptySteps, 'EMPTY_STEPS']
  ]) {
    await t.test(name, async () => {
      const client = new AMapWalkingClient({
        keyProvider: keyProvider(),
        fetchImpl: async () => jsonResponse(body)
      });
      await assert.rejects(
        client.requestWalkingRoute({
          origin: createGcj02Coordinate(120, 30),
          destination: createGcj02Coordinate(120.002, 30.002)
        }),
        error => error.code === code
      );
    });
  }
});

test('解析器：距离/时间单位、字段与合并 polyline 正确', async () => {
  const route = new AMapRouteParser().parse(await fixture('walking-success.min.json'));

  assert.equal(route.totalDistanceM, 320);
  assert.equal(route.totalDurationS, 240);
  assert.equal(route.steps.length, 2);
  assert.deepEqual(route.steps[0], {
    index: 0,
    instruction: '沿示例路向东直行',
    orientation: '东',
    roadName: '示例路',
    distanceM: 180,
    durationS: 120,
    action: '直行',
    assistantAction: '',
    walkType: '0',
    maneuver: Maneuver.STRAIGHT,
    polyline: route.steps[0].polyline,
    start: route.steps[0].polyline[0],
    end: route.steps[0].polyline[1]
  });
  assert.equal(route.steps[1].maneuver, Maneuver.ARRIVE);
  assert.equal(route.polyline.length, 3);
  assert.deepEqual(route.polyline.map(point => point.datum), [
    CoordinateDatum.GCJ02,
    CoordinateDatum.GCJ02,
    CoordinateDatum.GCJ02
  ]);
});

test('解析器兼容单对象、空可选字段、单点与未知动作回退', async () => {
  const route = new AMapRouteParser().parse(await fixture('walking-edge-cases.synthetic.json'));

  assert.equal(route.totalDistanceM, 15);
  assert.equal(route.totalDurationS, 9);
  assert.equal(route.steps[0].roadName, '');
  assert.equal(route.steps[0].action, '');
  assert.equal(route.steps[0].polyline.length, 1);
  assert.deepEqual(route.steps[0].start, route.steps[0].end);
  assert.equal(route.steps[1].maneuver, Maneuver.UNKNOWN);
  assert.equal(route.steps[1].instruction, '按现场指示继续');
  assert.equal(route.polyline.length, 2);
});

test('Route polyline 按首次出现顺序去除非相邻重复坐标', () => {
  const response = {
    status: '1',
    infocode: '10000',
    route: {
      paths: [{
        distance: '3',
        cost: { duration: '3' },
        steps: [
          { instruction: '第一段', step_distance: '2', polyline: '120.000000,30.000000;120.001000,30.001000' },
          { instruction: '第二段', step_distance: '1', polyline: '120.000000,30.000000;120.002000,30.002000' }
        ]
      }]
    }
  };

  const route = new AMapRouteParser().parse(response);

  assert.equal(route.steps[0].polyline.length, 2);
  assert.equal(route.steps[1].polyline.length, 2);
  assert.deepEqual(route.polyline.map(({ lng, lat }) => [lng, lat]), [
    [120, 30],
    [120.001, 30.001],
    [120.002, 30.002]
  ]);
});

test('手机端预览：路线米/秒转换为距离和预计时间摘要', async () => {
  const route = new AMapRouteParser().parse(await fixture('walking-success.min.json'));

  assert.deepEqual(createRoutePreviewModel(route), {
    distanceText: '320 米',
    durationText: '4 分钟',
    summary: '步行 320 米 · 预计 4 分钟'
  });
});

test('动作映射覆盖项目 Maneuver 枚举的通用规则', () => {
  assert.equal(mapAmapManeuver({ action: '左转' }), Maneuver.LEFT);
  assert.equal(mapAmapManeuver({ action: '右转' }), Maneuver.RIGHT);
  assert.equal(mapAmapManeuver({ action: '左前方' }), Maneuver.SLIGHT_LEFT);
  assert.equal(mapAmapManeuver({ action: '右前方' }), Maneuver.SLIGHT_RIGHT);
  assert.equal(mapAmapManeuver({ action: '掉头' }), Maneuver.UTURN);
  assert.equal(mapAmapManeuver({ action: '通过人行横道' }), Maneuver.CROSSWALK);
  assert.equal(mapAmapManeuver({ assistantAction: '上楼梯' }), Maneuver.STAIRS);
  assert.equal(mapAmapManeuver({ assistantAction: '到达目的地' }), Maneuver.ARRIVE);
  assert.equal(mapAmapManeuver({ action: '无法识别动作' }), Maneuver.UNKNOWN);
});

test('解析器拒绝空路线和高德错误状态', async t => {
  for (const [name, fixtureName, code] of [
    ['空路线', 'walking-empty-route.synthetic.json', 'EMPTY_PATHS'],
    ['错误状态', 'walking-error.synthetic.json', 'AMAP_ERROR']
  ]) {
    await t.test(name, async () => {
      const response = await fixture(fixtureName);
      assert.throws(
        () => new AMapRouteParser().parse(response),
        error => error.code === code
      );
    });
  }
});
