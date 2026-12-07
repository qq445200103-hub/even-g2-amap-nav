import test from 'node:test';
import assert from 'node:assert/strict';

import { CoordinateConverter } from '../app/src/amap/coordinate-converter.js';
import { AmapConfigurationError, formatSafeErrorForLog } from '../app/src/amap/errors.js';
import { KeyProvider } from '../app/src/amap/key-provider.js';
import { CoordinateDatum, createGcj02Coordinate, createWgs84Coordinate } from '../app/src/geo/coordinate.js';
import {
  coordinateFromAmapPoi,
  normalizeLocationForAmap
} from '../app/src/navigation/location-normalizer.js';

const TEST_KEY = ['test', 'only', 'amap', 'credential'].join('-');

function createKeyProvider(key = TEST_KEY) {
  return new KeyProvider({ envKey: key, storage: null });
}

function jsonResponse(body, ok = true) {
  return {
    ok,
    async json() {
      return body;
    }
  };
}

test('成功转换：WGS84 输入返回带 GCJ-02 标记的坐标', async () => {
  const converter = new CoordinateConverter({
    keyProvider: createKeyProvider(),
    fetchImpl: async () => jsonResponse({ status: '1', locations: '116.403981,39.910110' })
  });

  const result = await converter.convertWgs84ToGcj02(createWgs84Coordinate(116.3976, 39.9054));

  assert.deepEqual(result, {
    lng: 116.403981,
    lat: 39.91011,
    datum: CoordinateDatum.GCJ02
  });
});

test('浏览器 GPS 输入标记为 WGS84', async () => {
  const { coordinateFromBrowserPosition } = await import('../app/src/navigation/location-normalizer.js');
  const result = coordinateFromBrowserPosition({
    coords: { longitude: 116.3976, latitude: 39.9054 }
  });

  assert.deepEqual(result, {
    lng: 116.3976,
    lat: 39.9054,
    datum: CoordinateDatum.WGS84
  });
});

test('status=0：返回可理解且不含 Key 的错误', async () => {
  const converter = new CoordinateConverter({
    keyProvider: createKeyProvider(),
    fetchImpl: async () => jsonResponse({ status: '0', info: 'INVALID_USER_KEY' })
  });

  await assert.rejects(
    converter.convertWgs84ToGcj02(createWgs84Coordinate(116.3976, 39.9054)),
    error => error.code === 'AMAP_ERROR'
      && /检查 Key 或服务权限/.test(error.message)
      && !error.message.includes(TEST_KEY)
  );
});

test('网络超时：逻辑终止请求并返回超时错误', async () => {
  const converter = new CoordinateConverter({
    keyProvider: createKeyProvider(),
    timeoutMs: 10,
    fetchImpl: () => new Promise(() => {})
  });

  await assert.rejects(
    converter.convertWgs84ToGcj02(createWgs84Coordinate(116.3976, 39.9054)),
    error => error.code === 'TIMEOUT' && /超时/.test(error.message)
  );
});

test('空结果：拒绝继续使用未转换的 WGS84 坐标', async () => {
  const input = createWgs84Coordinate(116.3976, 39.9054);
  const converter = new CoordinateConverter({
    keyProvider: createKeyProvider(),
    fetchImpl: async () => jsonResponse({ status: '1', locations: '' })
  });

  await assert.rejects(
    converter.convertWgs84ToGcj02(input),
    error => error.code === 'EMPTY_RESULT'
  );
  assert.equal(input.datum, CoordinateDatum.WGS84);
});

test('经纬度顺序：请求固定为经度在前、纬度在后且最多六位小数', async () => {
  let requestedUrl;
  const converter = new CoordinateConverter({
    keyProvider: createKeyProvider(),
    fetchImpl: async (...args) => {
      assert.equal(args.length, 1, 'Even Hub 兼容路径必须使用 fetch(url)');
      const [url] = args;
      requestedUrl = new URL(url);
      return jsonResponse({ status: '1', locations: '120.000000,30.000000' });
    }
  });

  await converter.convertWgs84ToGcj02(createWgs84Coordinate(116.12345678, 39.87654321));

  assert.equal(requestedUrl.searchParams.get('locations'), '116.123457,39.876543');
  assert.equal(requestedUrl.searchParams.get('coordsys'), 'gps');
  assert.equal(requestedUrl.searchParams.get('output'), 'json');
});

test('缓存命中与最小移动阈值：相同或极近坐标不重复请求', async () => {
  let calls = 0;
  const converter = new CoordinateConverter({
    keyProvider: createKeyProvider(),
    minimumMovementM: 3,
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse({ status: '1', locations: '116.403981,39.910110' });
    }
  });

  const first = await converter.convertWgs84ToGcj02(createWgs84Coordinate(116.3976, 39.9054));
  const cached = await converter.convertWgs84ToGcj02(createWgs84Coordinate(116.3976, 39.9054));
  const withinThreshold = await converter.convertWgs84ToGcj02(createWgs84Coordinate(116.3976001, 39.9054001));

  assert.equal(calls, 1);
  assert.strictEqual(cached, first);
  assert.strictEqual(withinThreshold, first);
});

test('并发去重：同一 WGS84 坐标共享一个进行中的请求', async () => {
  let calls = 0;
  let release;
  const pendingResponse = new Promise(resolve => {
    release = () => resolve(jsonResponse({ status: '1', locations: '116.403981,39.910110' }));
  });
  const converter = new CoordinateConverter({
    keyProvider: createKeyProvider(),
    fetchImpl: () => {
      calls += 1;
      return pendingResponse;
    }
  });
  const input = createWgs84Coordinate(116.3976, 39.9054);

  const first = converter.convertWgs84ToGcj02(input);
  const second = converter.convertWgs84ToGcj02(input);
  release();

  assert.deepEqual(await first, await second);
  assert.equal(calls, 1);
});

test('高德 POI 不转换：GCJ-02 坐标直接通过且不调用 fetch', async () => {
  let calls = 0;
  const converter = new CoordinateConverter({
    keyProvider: createKeyProvider(),
    fetchImpl: async () => {
      calls += 1;
      throw new Error('不应调用');
    }
  });
  const poiCoordinate = coordinateFromAmapPoi({ location: '116.403981,39.910110' });

  const result = await normalizeLocationForAmap(poiCoordinate, converter);

  assert.deepEqual(result, poiCoordinate);
  assert.equal(result.datum, CoordinateDatum.GCJ02);
  assert.equal(calls, 0);
});

test('高德路线点标记为 GCJ-02 且不二次转换', async () => {
  const { coordinateFromAmapRoutePoint } = await import('../app/src/navigation/location-normalizer.js');
  let calls = 0;
  const converter = new CoordinateConverter({
    keyProvider: createKeyProvider(),
    fetchImpl: async () => {
      calls += 1;
      throw new Error('不应调用');
    }
  });
  const routePoint = coordinateFromAmapRoutePoint('116.410000,39.920000');

  const result = await normalizeLocationForAmap(routePoint, converter);

  assert.deepEqual(result, routePoint);
  assert.equal(result.datum, CoordinateDatum.GCJ02);
  assert.equal(calls, 0);
});

test('Key 不出现在错误日志：网络异常被安全错误替代', async () => {
  const converter = new CoordinateConverter({
    keyProvider: createKeyProvider(),
    fetchImpl: async () => {
      throw new Error(`request failed for credential ${TEST_KEY}`);
    }
  });

  try {
    await converter.convertWgs84ToGcj02(createWgs84Coordinate(116.3976, 39.9054));
    assert.fail('转换应失败');
  } catch (error) {
    const logged = JSON.stringify(formatSafeErrorForLog(error));
    assert.equal(error.code, 'UNKNOWN');
    assert.equal(logged.includes(TEST_KEY), false);
  }
});

test('缺少 Key：KeyProvider 明确要求用户设置，不回退为空值', () => {
  const provider = new KeyProvider({ envKey: '', storage: null });

  assert.throws(() => provider.getKey(), AmapConfigurationError);
});

test('坐标系隔离：GCJ-02 不允许再次送入 WGS84 转换方法', async () => {
  const converter = new CoordinateConverter({
    keyProvider: createKeyProvider(),
    fetchImpl: async () => jsonResponse({ status: '1', locations: '0,0' })
  });

  await assert.rejects(
    converter.convertWgs84ToGcj02(createGcj02Coordinate(116.4, 39.9)),
    /坐标类型错误/
  );
});
