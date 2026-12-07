import {
  CoordinateDatum,
  assertCoordinateDatum,
  coordinateCacheKey,
  createGcj02Coordinate,
  formatCoordinateValue
} from '../geo/coordinate.js';
import { distanceMeters } from '../geo/distance.js';
import { isDirectFetchInterruption, startDirectFetch } from './direct-fetch.js';
import { CoordinateConversionError, toSafeError } from './errors.js';

export const AMAP_COORDINATE_CONVERT_ENDPOINT = 'https://restapi.amap.com/v3/assistant/coordinate/convert';

export class CoordinateConverter {
  constructor({
    keyProvider,
    fetchImpl = globalThis.fetch,
    timeoutMs = 8000,
    minimumMovementM = 3
  } = {}) {
    if (!keyProvider?.getKey) throw new TypeError('CoordinateConverter 需要 KeyProvider');
    if (typeof fetchImpl !== 'function') throw new TypeError('CoordinateConverter 需要 fetch 实现');

    this.keyProvider = keyProvider;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.minimumMovementM = minimumMovementM;
    this.cache = new Map();
    this.inFlight = new Map();
    this.lastSuccessful = null;
  }

  async convertWgs84ToGcj02(input) {
    const source = assertCoordinateDatum(input, CoordinateDatum.WGS84);
    const cacheKey = coordinateCacheKey(source);

    if (this.cache.has(cacheKey)) return this.cache.get(cacheKey);

    if (this.lastSuccessful
      && distanceMeters(source, this.lastSuccessful.source) < this.minimumMovementM) {
      return this.lastSuccessful.result;
    }

    if (this.inFlight.has(cacheKey)) return this.inFlight.get(cacheKey);

    const conversion = this.#requestConversion(source)
      .then(result => {
        this.cache.set(cacheKey, result);
        this.lastSuccessful = { source, result };
        return result;
      })
      .finally(() => {
        this.inFlight.delete(cacheKey);
      });

    this.inFlight.set(cacheKey, conversion);
    return conversion;
  }

  acceptGcj02(input) {
    return assertCoordinateDatum(input, CoordinateDatum.GCJ02);
  }

  clearCache() {
    this.cache.clear();
    this.lastSuccessful = null;
  }

  async #requestConversion(source) {
    try {
      const url = new URL(AMAP_COORDINATE_CONVERT_ENDPOINT);
      url.searchParams.set('locations', `${formatCoordinateValue(source.lng)},${formatCoordinateValue(source.lat)}`);
      url.searchParams.set('coordsys', 'gps');
      url.searchParams.set('output', 'json');
      url.searchParams.set('key', this.keyProvider.getKey());

      const task = startDirectFetch(this.fetchImpl, url.toString(), { timeoutMs: this.timeoutMs });
      const response = await task.promise;
      if (!response?.ok) {
        throw new CoordinateConversionError('高德坐标转换服务暂时不可用，请稍后重试', {
          code: 'HTTP_ERROR'
        });
      }

      const data = await response.json();
      if (data?.status !== '1') {
        throw new CoordinateConversionError('高德坐标转换失败，请检查 Key 或服务权限', {
          code: 'AMAP_ERROR'
        });
      }

      if (typeof data.locations !== 'string' || !data.locations.trim()) {
        throw new CoordinateConversionError('高德坐标转换未返回有效坐标，请重试', {
          code: 'EMPTY_RESULT'
        });
      }

      const [lngText, latText] = data.locations.split(',');
      const lng = Number(lngText);
      const lat = Number(latText);
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        throw new CoordinateConversionError('高德坐标转换返回了无效坐标，请重试', {
          code: 'INVALID_RESULT'
        });
      }

      return createGcj02Coordinate(lng, lat);
    } catch (error) {
      if (isDirectFetchInterruption(error) && error.reason === 'timeout') {
        throw new CoordinateConversionError('高德坐标转换请求超时，请检查网络后重试', {
          code: 'TIMEOUT'
        });
      }

      throw toSafeError(error);
    }
  }
}
