import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import { KeyProvider } from '../app/src/amap/key-provider.js';
import { AMapRouteParser } from '../app/src/amap/route-parser.js';
import { AMapWalkingClient } from '../app/src/amap/walking-client.js';
import { createGcj02Coordinate } from '../app/src/geo/coordinate.js';

const liveEnabled = process.env.RUN_AMAP_INTEGRATION === '1';
const integrationKey = liveEnabled ? await readLocalKey() : '';

test('可选集成：本机 Key 调用高德步行路线', {
  skip: !liveEnabled || !integrationKey
}, async () => {
  const client = new AMapWalkingClient({
    keyProvider: new KeyProvider({ envKey: integrationKey, storage: null }),
    timeoutMs: 15000
  });
  const response = await client.requestWalkingRoute({
    origin: createGcj02Coordinate(120.000000, 30.000000),
    destination: createGcj02Coordinate(120.002000, 30.002000)
  });
  const route = new AMapRouteParser().parse(response);

  assert.ok(route.totalDistanceM > 0);
  assert.ok(route.steps.length > 0);
});

async function readLocalKey() {
  try {
    const content = await readFile(new URL('../app/.env.local', import.meta.url), 'utf8');
    const line = content.split(/\r?\n/).find(entry => /^\s*VITE_AMAP_KEY\s*=/.test(entry));
    const value = line?.split('=', 2)[1]?.trim() ?? '';
    return /^(your_amap_key_here|replace_me|placeholder)$/i.test(value) ? '' : value;
  } catch {
    return '';
  }
}
