import assert from 'node:assert/strict';
import test from 'node:test';

import { NavigationDiagnostics } from '../app/src/diagnostics/navigation-diagnostics.js';

const position = { lng: 120, lat: 30, timestamp: 1_700_000_000_000, accuracyM: 8 };
const snapshot = {
  stepIndex: 1,
  distanceToManeuverM: 120,
  offRouteDistanceM: 31,
  diagnostics: { offRouteDurationMs: 5_100 },
};
const hud = { distanceText: '120m', currentText: '右转进入测试路', nextText: '下一步 ← 测试二路' };

test('诊断默认关闭且不记录', () => {
  const diagnostics = new NavigationDiagnostics();
  assert.equal(diagnostics.record({ position, snapshot, hud }), null);
  assert.deepEqual(diagnostics.list(), []);
});

test('诊断只保存相对距离、必要状态和 HUD 文本', () => {
  const diagnostics = new NavigationDiagnostics();
  diagnostics.setEnabled(true);
  diagnostics.record({ position, snapshot, hud, reason: 'off-route-threshold' });
  diagnostics.record({
    position: { ...position, lng: 120.0001, lat: 30.0001, timestamp: position.timestamp + 1_000 },
    snapshot,
    hud,
  });
  const entries = diagnostics.list();
  assert.equal(entries.length, 2);
  assert.equal(entries[0].relativeEastM, 0);
  assert.equal(entries[0].relativeNorthM, 0);
  assert.ok(entries[1].relativeEastM > 9);
  assert.ok(entries[1].relativeNorthM > 11);
  assert.equal(entries[0].rerouteReason, 'off-route-threshold');
  assert.equal(entries[0].hud.current, '右转进入测试路');
  assert.equal('lng' in entries[0], false);
  assert.equal('lat' in entries[0], false);
});

test('诊断导出不包含绝对坐标或疑似 Key 字段', () => {
  const diagnostics = new NavigationDiagnostics();
  diagnostics.setEnabled(true);
  diagnostics.record({ position, snapshot, hud });
  const exported = diagnostics.exportText();
  assert.match(exported, /位置属于敏感信息/);
  assert.match(exported, /relative-meters-only/);
  assert.doesNotMatch(exported, /"lng"|"lat"|apiKey|amapKey|VITE_AMAP_KEY/);
  assert.doesNotMatch(exported, /120\.000000|30\.000000/);
});
