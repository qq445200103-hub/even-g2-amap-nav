import assert from 'node:assert/strict';
import test from 'node:test';

import { KeyProvider } from '../app/src/amap/key-provider.js';
import { AMapPlaceClient } from '../app/src/amap/place-client.js';

function response(data, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => data };
}

test('未配置 Key 时地点搜索不发送请求', async () => {
  let calls = 0;
  const client = new AMapPlaceClient({
    keyProvider: new KeyProvider({ storage: null }),
    fetchImpl: async () => { calls += 1; return response({}); },
  });
  await assert.rejects(() => client.search('市民中心'), /未配置/);
  assert.equal(calls, 0);
});

test('地点搜索返回名称、地址、GCJ-02 与 POI ID', async () => {
  const client = new AMapPlaceClient({
    keyProvider: new KeyProvider({ envKey: 'test-placeholder', storage: null }),
    fetchImpl: async (...args) => {
      assert.equal(args.length, 1, 'Even Hub 兼容路径必须使用 fetch(url)');
      const [url] = args;
      const parsed = new URL(url);
      assert.equal(parsed.searchParams.get('keywords'), '深圳市民中心');
      assert.equal(parsed.searchParams.get('output'), 'json');
      return response({
        status: '1',
        infocode: '10000',
        pois: [{ id: 'poi-id', name: '深圳市民中心', address: '福中三路', location: '114.057900,22.543100' }],
      });
    },
  });
  const places = await client.search('深圳市民中心');
  assert.deepEqual(places[0], {
    name: '深圳市民中心',
    address: '福中三路',
    coordinate: { lng: 114.0579, lat: 22.5431, datum: 'GCJ-02' },
    poiId: 'poi-id',
    source: 'amap',
  });
});

test('Key 无效返回明确中文错误且不包含 Key', async () => {
  const marker = 'test-sensitive-placeholder';
  const client = new AMapPlaceClient({
    keyProvider: new KeyProvider({ envKey: marker, storage: null }),
    fetchImpl: async () => response({ status: '0', info: marker, infocode: '10001' }),
  });
  await assert.rejects(
    () => client.search('市民中心'),
    error => /Key 无效/.test(error.message) && !error.message.includes(marker),
  );
});

test('空 POI 和网络错误分别返回空数组与脱敏中文错误', async t => {
  await t.test('空 POI', async () => {
    const client = new AMapPlaceClient({
      keyProvider: new KeyProvider({ envKey: 'test-placeholder', storage: null }),
      fetchImpl: async () => response({ status: '1', pois: [] }),
    });
    assert.deepEqual(await client.search('不存在'), []);
  });
  await t.test('断网', async () => {
    const client = new AMapPlaceClient({
      keyProvider: new KeyProvider({ envKey: 'test-placeholder', storage: null }),
      fetchImpl: async () => { throw new Error('socket failed with URL details'); },
    });
    await assert.rejects(() => client.search('市民中心'), /网络连接失败/);
  });
});

test('本机 Key 优先于开发环境 Key，清除后回退环境 Key', () => {
  const storage = new Map();
  const provider = new KeyProvider({
    envKey: 'environment-placeholder',
    storage: {
      getItem: key => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value),
      removeItem: key => storage.delete(key),
    },
  });
  provider.saveLocalKey('local-placeholder');
  assert.equal(provider.getSource(), 'local');
  assert.equal(provider.getKey(), 'local-placeholder');
  provider.clearLocalKey();
  assert.equal(provider.getSource(), 'environment');
  assert.equal(provider.getKey(), 'environment-placeholder');
});
