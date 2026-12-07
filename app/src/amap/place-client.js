import { createGcj02Coordinate } from '../geo/coordinate.js';
import { isDirectFetchInterruption, startDirectFetch } from './direct-fetch.js';
import { AmapConfigurationError, WalkingRouteError } from './errors.js';

export const AMAP_PLACE_ENDPOINT = 'https://restapi.amap.com/v3/place/text';

export class AMapPlaceClient {
  constructor({ keyProvider, fetchImpl = globalThis.fetch, timeoutMs = 8_000 } = {}) {
    if (!keyProvider?.getKey) throw new TypeError('AMapPlaceClient 需要 KeyProvider');
    if (typeof fetchImpl !== 'function') throw new TypeError('AMapPlaceClient 需要 fetch 实现');
    this.keyProvider = keyProvider;
    this.fetchImpl = fetchImpl;
    this.timeoutMs = timeoutMs;
    this.activeTask = null;
  }

  async search(keyword, { limit = 10 } = {}) {
    const normalizedKeyword = String(keyword ?? '').trim();
    if (!normalizedKeyword) return [];
    this.activeTask?.cancel();

    let task;
    try {
      const url = new URL(AMAP_PLACE_ENDPOINT);
      url.searchParams.set('key', this.keyProvider.getKey());
      url.searchParams.set('keywords', normalizedKeyword);
      url.searchParams.set('city', '全国');
      url.searchParams.set('citylimit', 'false');
      url.searchParams.set('offset', String(limit));
      url.searchParams.set('page', '1');
      url.searchParams.set('output', 'json');

      task = startDirectFetch(this.fetchImpl, url.toString(), { timeoutMs: this.timeoutMs });
      this.activeTask = task;
      const response = await task.promise;
      if (!response?.ok) throw new WalkingRouteError('地点搜索服务暂时不可用', { code: 'HTTP_ERROR' });
      const data = await response.json();
      if (String(data?.status) !== '1') {
        const code = String(data?.infocode ?? '');
        const invalidKey = ['10001', '10002', '10003', '10007', '10008', '10009', '10012'].includes(code);
        throw new WalkingRouteError(
          invalidKey ? '高德 Key 无效或没有 Web 服务权限' : '高德地点搜索失败，请稍后重试',
          { code: invalidKey ? 'INVALID_KEY' : 'AMAP_ERROR', amapInfocode: code.slice(0, 12) },
        );
      }

      return (Array.isArray(data.pois) ? data.pois : []).flatMap((poi) => {
        if (typeof poi?.location !== 'string') return [];
        const [lng, lat] = poi.location.split(',');
        try {
          return [{
            name: String(poi.name || '未命名地点'),
            address: normalizeAddress(poi),
            coordinate: createGcj02Coordinate(lng, lat),
            poiId: Array.isArray(poi.id) ? String(poi.id[0] ?? '') : String(poi.id ?? ''),
            source: 'amap',
          }];
        } catch {
          return [];
        }
      });
    } catch (error) {
      if (error instanceof AmapConfigurationError || error instanceof WalkingRouteError) throw error;
      if (isDirectFetchInterruption(error)) {
        const timedOut = error.reason === 'timeout';
        throw new WalkingRouteError(
          timedOut ? '地点搜索超时，请检查网络后重试' : '地点搜索已取消，请重试',
          { code: timedOut ? 'TIMEOUT' : 'CANCELLED' },
        );
      }
      throw new WalkingRouteError('网络连接失败，无法搜索地点', { code: 'NETWORK_ERROR' });
    } finally {
      if (this.activeTask === task) this.activeTask = null;
    }
  }

  cancel() {
    this.activeTask?.cancel();
  }
}

function normalizeAddress(poi) {
  if (Array.isArray(poi.address)) return poi.address.filter(Boolean).join('');
  if (poi.address) return String(poi.address);
  return [poi.pname, poi.cityname, poi.adname].flat().filter(Boolean).join('') || '暂无详细地址';
}
