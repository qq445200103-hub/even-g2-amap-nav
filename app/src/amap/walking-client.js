import { CoordinateDatum, assertCoordinateDatum, formatCoordinateValue } from '../geo/coordinate.js';
import { isDirectFetchInterruption, startDirectFetch } from './direct-fetch.js';
import { AmapConfigurationError, WalkingRouteError } from './errors.js';

export const AMAP_WALKING_ENDPOINT = 'https://restapi.amap.com/v5/direction/walking';
export const AMAP_WALKING_SHOW_FIELDS = 'cost,navi,polyline';

export class AMapWalkingClient {
  constructor({ keyProvider, fetchImpl = globalThis.fetch, timeoutMs = 10000 } = {}) {
    if (!keyProvider?.getKey) throw new TypeError('AMapWalkingClient 需要 KeyProvider');
    if (typeof fetchImpl !== 'function') throw new TypeError('AMapWalkingClient 需要 fetch 实现');

    this.keyProvider = keyProvider;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.activeRequest = null;
  }

  async requestWalkingRoute({ origin, destination, destinationId, signal } = {}) {
    if (this.activeRequest) {
      throw new WalkingRouteError('已有步行路线请求正在处理中，请稍候', {
        code: 'IN_FLIGHT'
      });
    }

    const normalizedOrigin = assertCoordinateDatum(origin, CoordinateDatum.GCJ02);
    const normalizedDestination = assertCoordinateDatum(destination, CoordinateDatum.GCJ02);
    const requestState = {
      cancelled: false,
      task: null,
      promise: null
    };

    requestState.promise = this.#performRequest({
      origin: normalizedOrigin,
      destination: normalizedDestination,
      destinationId,
      signal,
      requestState
    });
    this.activeRequest = requestState;

    try {
      return await requestState.promise;
    } finally {
      if (this.activeRequest === requestState) this.activeRequest = null;
    }
  }

  async cancelCurrentRequest() {
    const active = this.activeRequest;
    if (!active) return false;

    active.cancelled = true;
    active.task?.cancel();
    try {
      await active.promise;
    } catch {
      // Cancellation is intentionally consumed by this helper.
    }
    return true;
  }

  async #performRequest({ origin, destination, destinationId, signal, requestState }) {
    try {
      const url = new URL(AMAP_WALKING_ENDPOINT);
      const key = this.keyProvider.getKey();
      url.searchParams.set('key', key);
      url.searchParams.set('origin', formatCoordinate(origin));
      url.searchParams.set('destination', formatCoordinate(destination));
      url.searchParams.set('output', 'json');
      url.searchParams.set('isindoor', '0');
      url.searchParams.set('show_fields', AMAP_WALKING_SHOW_FIELDS);
      if (destinationId !== undefined && destinationId !== null && String(destinationId).trim()) {
        url.searchParams.set('destination_id', String(destinationId).trim());
      }

      const task = startDirectFetch(this.fetchImpl, url.toString(), {
        timeoutMs: this.timeoutMs,
        signal,
      });
      requestState.task = task;
      const response = await task.promise;
      if (!response?.ok) {
        throw new WalkingRouteError('高德步行路线服务暂时不可用，请稍后重试', {
          code: 'HTTP_ERROR',
          httpStatus: Number.isInteger(response?.status) ? response.status : undefined
        });
      }

      let data;
      try {
        data = await response.json();
      } catch {
        throw new WalkingRouteError('高德步行路线返回了无法解析的数据，请稍后重试', {
          code: 'INVALID_JSON'
        });
      }

      validateAmapResponse(data, key);
      return data;
    } catch (error) {
      if (error instanceof AmapConfigurationError || error instanceof WalkingRouteError) throw error;
      if (isDirectFetchInterruption(error)) {
        if (error.reason === 'timeout') {
          throw new WalkingRouteError('高德步行路线请求超时，请检查网络后重试', {
            code: 'TIMEOUT'
          });
        }

        throw new WalkingRouteError('步行路线请求已取消', {
          code: requestState.cancelled ? 'CANCELLED' : 'ABORTED'
        });
      }

      throw new WalkingRouteError('步行路线请求失败，请检查网络后重试', {
        code: 'NETWORK_ERROR'
      });
    }
  }
}

function formatCoordinate(coordinate) {
  return `${formatCoordinateValue(coordinate.lng)},${formatCoordinateValue(coordinate.lat)}`;
}

function validateAmapResponse(data, key) {
  const status = String(data?.status ?? '');
  const infocode = String(data?.infocode ?? '');
  if (status !== '1' || (infocode && infocode !== '10000')) {
    const safeInfo = sanitizeAmapText(data?.info, key);
    const safeInfocode = sanitizeAmapText(data?.infocode, key);
    const suffix = [safeInfo, safeInfocode].filter(Boolean).join(' / ');
    throw new WalkingRouteError(
      suffix ? `高德步行路线请求失败：${suffix}` : '高德步行路线请求失败，请检查 Key 或服务权限',
      {
        code: 'AMAP_ERROR',
        amapInfo: safeInfo || undefined,
        amapInfocode: safeInfocode || undefined
      }
    );
  }

  const paths = normalizeCollection(data?.route?.paths, 'path');
  if (paths.length === 0) {
    throw new WalkingRouteError('高德未返回可用的步行路线', {
      code: 'EMPTY_PATHS'
    });
  }

  const steps = normalizeCollection(paths[0]?.steps, 'step');
  if (steps.length === 0) {
    throw new WalkingRouteError('高德步行路线没有可用的分段指令', {
      code: 'EMPTY_STEPS'
    });
  }
}

function normalizeCollection(value, nestedKey) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  if (nestedKey in value) return normalizeCollection(value[nestedKey], nestedKey);
  return [value];
}

function sanitizeAmapText(value, key) {
  if (value === undefined || value === null) return '';
  const withoutKnownKey = key ? String(value).split(key).join('[已省略]') : String(value);
  return withoutKnownKey
    .replace(/https?:\/\/\S+/gi, '[已省略]')
    .replace(/\bkey\s*[=:]\s*\S+/gi, 'key=[已省略]')
    .replace(/[^\p{L}\p{N}_\-\s\[\]]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
}
