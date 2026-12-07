import assert from 'node:assert/strict';
import test from 'node:test';

import { AppLocationAccuracy } from '../app/node_modules/@evenrealities/even_hub_sdk/dist/index.js';
import {
  AppLocationErrorCode,
  EvenAppLocationProvider,
  appLocationToWgs84,
} from '../app/src/location/even-app-location.js';
import { locationErrorMessage } from '../app/src/ui/error-messages.js';

function createBridge(overrides = {}) {
  return {
    getAppLocation: async () => ({
      longitude: 112.998000,
      latitude: 28.195000,
      accuracy: 8,
      timestamp: 1_700_000_000_000,
    }),
    startAppLocationUpdates: async () => true,
    stopAppLocationUpdates: async () => true,
    onAppLocationChanged: () => () => {},
    ...overrides,
  };
}

test('一次定位使用 Even App High 精度 API 并输出 WGS84 Position', async () => {
  let options;
  const provider = new EvenAppLocationProvider({
    bridgeProvider: async () => createBridge({
      getAppLocation: async value => {
        options = value;
        return {
          longitude: 112.998,
          latitude: 28.195,
          accuracy: 6,
          timestamp: 1_700_000_000,
        };
      },
    }),
  });

  assert.deepEqual(await provider.getCurrentPosition(), {
    lng: 112.998,
    lat: 28.195,
    datum: 'WGS84',
    accuracyM: 6,
    timestamp: 1_700_000_000_000,
  });
  assert.deepEqual(options, {
    accuracy: AppLocationAccuracy.High,
    timeoutMs: 5_000,
  });
});

test('连续定位使用 High/1000ms/3m，事件转换并在停止时退订', async () => {
  let startOptions;
  let listener;
  let unsubscribeCalls = 0;
  let stopCalls = 0;
  const bridge = createBridge({
    startAppLocationUpdates: async options => {
      startOptions = options;
      return true;
    },
    onAppLocationChanged: callback => {
      listener = callback;
      return () => { unsubscribeCalls += 1; };
    },
    stopAppLocationUpdates: async () => {
      stopCalls += 1;
      return true;
    },
  });
  const provider = new EvenAppLocationProvider({ bridgeProvider: () => bridge });
  const positions = [];

  assert.equal(await provider.startUpdates(position => positions.push(position)), true);
  listener({ longitude: 113, latitude: 28.2, accuracy: 9, timestamp: 2_000 });
  assert.deepEqual(startOptions, {
    accuracy: AppLocationAccuracy.High,
    intervalMs: 1_000,
    distanceFilter: 3,
  });
  assert.equal(positions[0].datum, 'WGS84');
  assert.equal(positions[0].accuracyM, 9);

  assert.equal(await provider.stopUpdates(), true);
  assert.equal(unsubscribeCalls, 1);
  assert.equal(stopCalls, 1);
  assert.equal(await provider.stopUpdates(), false);
});

test('location=null 与无效坐标分别返回明确错误', async t => {
  await t.test('location=null', async () => {
    const provider = new EvenAppLocationProvider({
      bridgeProvider: () => createBridge({ getAppLocation: async () => null }),
    });
    await assert.rejects(
      provider.getCurrentPosition(),
      error => error.code === AppLocationErrorCode.LOCATION_NULL && /location=null/.test(error.message),
    );
  });

  await t.test('无效坐标', () => {
    assert.throws(
      () => appLocationToWgs84({ longitude: 'bad', latitude: 28 }),
      error => error.code === AppLocationErrorCode.INVALID_LOCATION,
    );
  });
});

test('真机错误区分权限、超时、bridge 失败与 SDK bridge 不可用', async t => {
  for (const [name, thrown, expectedCode, expectedText] of [
    ['系统定位未授权', new Error('permission denied'), AppLocationErrorCode.SYSTEM_PERMISSION_DENIED, /系统定位未授权/],
    ['定位超时', new Error('location timeout'), AppLocationErrorCode.TIMEOUT, /定位超时/],
    ['bridge 失败', new Error('native location failed'), AppLocationErrorCode.BRIDGE_LOCATION_FAILED, /bridge 定位失败/],
    ['bridge 不可用', new Error('Flutter handler not available'), AppLocationErrorCode.BRIDGE_UNAVAILABLE, /SDK bridge 不可用/],
  ]) {
    await t.test(name, async () => {
      const provider = new EvenAppLocationProvider({
        bridgeProvider: () => createBridge({ getAppLocation: async () => { throw thrown; } }),
      });
      await assert.rejects(
        provider.getCurrentPosition(),
        error => error.code === expectedCode
          && expectedText.test(locationErrorMessage(error)),
      );
    });
  }

  await t.test('bridge 调用悬挂时由外层超时终止', async () => {
    const provider = new EvenAppLocationProvider({
      bridgeProvider: () => createBridge({ getAppLocation: () => new Promise(() => {}) }),
      oneShotTimeoutMs: 1,
    });
    await assert.rejects(
      provider.getCurrentPosition(),
      error => error.code === AppLocationErrorCode.TIMEOUT,
    );
  });
});

test('SDK bridge 方法缺失或等待超时，不回退 navigator.geolocation', async t => {
  await t.test('方法缺失', async () => {
    const provider = new EvenAppLocationProvider({ bridgeProvider: () => ({}) });
    await assert.rejects(
      provider.getCurrentPosition(),
      error => error.code === AppLocationErrorCode.BRIDGE_UNAVAILABLE,
    );
  });

  await t.test('bridge 等待超时', async () => {
    const provider = new EvenAppLocationProvider({
      bridgeProvider: () => new Promise(() => {}),
      bridgeReadyTimeoutMs: 5,
    });
    await assert.rejects(
      provider.getCurrentPosition(),
      error => error.code === AppLocationErrorCode.BRIDGE_UNAVAILABLE,
    );
  });
});

test('连续定位启动失败与事件空值均有独立错误', async t => {
  await t.test('启动失败', async () => {
    const provider = new EvenAppLocationProvider({
      bridgeProvider: () => createBridge({ startAppLocationUpdates: async () => false }),
    });
    await assert.rejects(
      provider.startUpdates(() => {}),
      error => error.code === AppLocationErrorCode.BRIDGE_LOCATION_FAILED,
    );
  });

  await t.test('事件 location=null', async () => {
    let listener;
    const provider = new EvenAppLocationProvider({
      bridgeProvider: () => createBridge({
        onAppLocationChanged: callback => {
          listener = callback;
          return () => {};
        },
      }),
    });
    const errors = [];
    await provider.startUpdates(() => assert.fail('空位置不应进入导航'), error => errors.push(error));
    listener(null);
    assert.equal(errors[0].code, AppLocationErrorCode.LOCATION_NULL);
    await provider.stopUpdates();
  });
});
