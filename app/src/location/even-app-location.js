import { AppLocationAccuracy } from '@evenrealities/even_hub_sdk';

import { createWgs84Coordinate } from '../geo/coordinate.js';

export const AppLocationErrorCode = Object.freeze({
  SYSTEM_PERMISSION_DENIED: 'SYSTEM_LOCATION_UNAUTHORIZED',
  BRIDGE_LOCATION_FAILED: 'EVEN_APP_BRIDGE_LOCATION_FAILED',
  TIMEOUT: 'APP_LOCATION_TIMEOUT',
  LOCATION_NULL: 'APP_LOCATION_NULL',
  BRIDGE_UNAVAILABLE: 'SDK_BRIDGE_UNAVAILABLE',
  INVALID_LOCATION: 'APP_LOCATION_INVALID',
});

export const APP_LOCATION_DEFAULTS = Object.freeze({
  accuracy: AppLocationAccuracy.High,
  oneShotTimeoutMs: 5_000,
  bridgeReadyTimeoutMs: 3_000,
  updateIntervalMs: 1_000,
  distanceFilterM: 3,
  fallbackAccuracyM: 45,
});

const ERROR_MESSAGES = Object.freeze({
  [AppLocationErrorCode.SYSTEM_PERMISSION_DENIED]: '系统定位未授权，请在手机设置中允许 Even Realities 使用定位',
  [AppLocationErrorCode.BRIDGE_LOCATION_FAILED]: 'Even App bridge 定位失败，请重启 Even App 后重试',
  [AppLocationErrorCode.TIMEOUT]: 'Even App 定位超时，请到开阔处重试',
  [AppLocationErrorCode.LOCATION_NULL]: 'Even App 未返回定位结果（location=null），请稍后重试',
  [AppLocationErrorCode.BRIDGE_UNAVAILABLE]: 'Even App SDK bridge 不可用，请从 Even App 内打开本应用',
  [AppLocationErrorCode.INVALID_LOCATION]: 'Even App 返回了无效定位，请稍后重试',
});

export class AppLocationError extends Error {
  constructor(code) {
    super(ERROR_MESSAGES[code] ?? ERROR_MESSAGES[AppLocationErrorCode.BRIDGE_LOCATION_FAILED]);
    this.name = 'AppLocationError';
    this.code = code;
  }
}

export class EvenAppLocationProvider {
  constructor({
    bridgeProvider,
    accuracy = APP_LOCATION_DEFAULTS.accuracy,
    oneShotTimeoutMs = APP_LOCATION_DEFAULTS.oneShotTimeoutMs,
    bridgeReadyTimeoutMs = APP_LOCATION_DEFAULTS.bridgeReadyTimeoutMs,
    updateIntervalMs = APP_LOCATION_DEFAULTS.updateIntervalMs,
    distanceFilterM = APP_LOCATION_DEFAULTS.distanceFilterM,
    fallbackAccuracyM = APP_LOCATION_DEFAULTS.fallbackAccuracyM,
  } = {}) {
    if (typeof bridgeProvider !== 'function') {
      throw new TypeError('EvenAppLocationProvider 需要 bridgeProvider');
    }
    this.bridgeProvider = bridgeProvider;
    this.accuracy = accuracy;
    this.oneShotTimeoutMs = oneShotTimeoutMs;
    this.bridgeReadyTimeoutMs = bridgeReadyTimeoutMs;
    this.updateIntervalMs = updateIntervalMs;
    this.distanceFilterM = distanceFilterM;
    this.fallbackAccuracyM = fallbackAccuracyM;
    this.activeBridge = null;
    this.unsubscribeLocation = null;
    this.updatesStarted = false;
  }

  async getCurrentPosition() {
    const bridge = await this.#requireBridge(['getAppLocation']);
    let location;
    try {
      location = await withTimeout(
        bridge.getAppLocation({
          accuracy: this.accuracy,
          timeoutMs: this.oneShotTimeoutMs,
        }),
        this.oneShotTimeoutMs + 500,
        AppLocationErrorCode.TIMEOUT,
      );
    } catch (error) {
      throw classifyAppLocationError(error);
    }

    if (location === null || location === undefined) {
      throw new AppLocationError(AppLocationErrorCode.LOCATION_NULL);
    }
    return appLocationToWgs84(location, { fallbackAccuracyM: this.fallbackAccuracyM });
  }

  async startUpdates(onLocation, onError = () => {}) {
    if (typeof onLocation !== 'function') throw new TypeError('位置更新回调必须是函数');
    await this.stopUpdates();

    const bridge = await this.#requireBridge([
      'startAppLocationUpdates',
      'onAppLocationChanged',
      'stopAppLocationUpdates',
    ]);

    let started;
    try {
      started = await bridge.startAppLocationUpdates({
        accuracy: this.accuracy,
        intervalMs: this.updateIntervalMs,
        distanceFilter: this.distanceFilterM,
      });
    } catch (error) {
      throw classifyAppLocationError(error);
    }
    if (started !== true) {
      throw new AppLocationError(AppLocationErrorCode.BRIDGE_LOCATION_FAILED);
    }

    this.activeBridge = bridge;
    this.updatesStarted = true;
    try {
      this.unsubscribeLocation = bridge.onAppLocationChanged(location => {
        try {
          if (location === null || location === undefined) {
            throw new AppLocationError(AppLocationErrorCode.LOCATION_NULL);
          }
          onLocation(appLocationToWgs84(location, { fallbackAccuracyM: this.fallbackAccuracyM }));
        } catch (error) {
          onError(classifyAppLocationError(error));
        }
      });
    } catch (error) {
      await this.stopUpdates();
      throw classifyAppLocationError(error, AppLocationErrorCode.BRIDGE_UNAVAILABLE);
    }
    return true;
  }

  async stopUpdates() {
    const bridge = this.activeBridge;
    const wasStarted = this.updatesStarted;
    this.activeBridge = null;
    this.updatesStarted = false;
    this.unsubscribeLocation?.();
    this.unsubscribeLocation = null;
    if (!bridge || !wasStarted) return false;

    try {
      return await bridge.stopAppLocationUpdates();
    } catch (error) {
      throw classifyAppLocationError(error);
    }
  }

  async #requireBridge(methodNames) {
    let bridge;
    try {
      bridge = await withTimeout(
        Promise.resolve().then(() => this.bridgeProvider()),
        this.bridgeReadyTimeoutMs,
        AppLocationErrorCode.BRIDGE_UNAVAILABLE,
      );
    } catch (error) {
      if (error instanceof AppLocationError) throw error;
      throw classifyAppLocationError(error, AppLocationErrorCode.BRIDGE_UNAVAILABLE);
    }

    if (!bridge || methodNames.some(name => typeof bridge[name] !== 'function')) {
      throw new AppLocationError(AppLocationErrorCode.BRIDGE_UNAVAILABLE);
    }
    return bridge;
  }
}

export function appLocationToWgs84(location, {
  fallbackAccuracyM = APP_LOCATION_DEFAULTS.fallbackAccuracyM,
  now = Date.now,
} = {}) {
  let coordinate;
  try {
    coordinate = createWgs84Coordinate(location?.longitude, location?.latitude);
  } catch {
    throw new AppLocationError(AppLocationErrorCode.INVALID_LOCATION);
  }

  const rawAccuracy = Number(location?.accuracy);
  const rawTimestamp = Number(location?.timestamp);
  const timestamp = Number.isFinite(rawTimestamp) && rawTimestamp > 0
    ? (rawTimestamp < 1_000_000_000_000 ? rawTimestamp * 1_000 : rawTimestamp)
    : now();

  return Object.freeze({
    ...coordinate,
    timestamp,
    accuracyM: Number.isFinite(rawAccuracy) && rawAccuracy >= 0
      ? rawAccuracy
      : fallbackAccuracyM,
  });
}

export function classifyAppLocationError(error, fallbackCode = AppLocationErrorCode.BRIDGE_LOCATION_FAILED) {
  if (error instanceof AppLocationError) return error;
  const code = String(error?.code ?? '').toLowerCase();
  const text = `${error?.name ?? ''} ${error?.message ?? ''}`.toLowerCase();

  if (error?.code === 1
    || /permission|unauthori[sz]ed|not.?allowed|access.?denied|权限|未授权|拒绝/.test(`${code} ${text}`)) {
    return new AppLocationError(AppLocationErrorCode.SYSTEM_PERMISSION_DENIED);
  }
  if (error?.code === 3 || /timeout|timed.?out|超时/.test(`${code} ${text}`)) {
    return new AppLocationError(AppLocationErrorCode.TIMEOUT);
  }
  if (/flutter.*handler|callhandler|bridge.*unavailable|bridge.*not.*available|sdk.*bridge|not.?implemented/.test(text)) {
    return new AppLocationError(AppLocationErrorCode.BRIDGE_UNAVAILABLE);
  }
  return new AppLocationError(fallbackCode);
}

function withTimeout(promise, timeoutMs, errorCode) {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  let timeoutId;
  const timeout = new Promise((_resolve, reject) => {
    timeoutId = setTimeout(
      () => reject(new AppLocationError(errorCode)),
      timeoutMs,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}
