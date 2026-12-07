#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

import { AMapRouteParser } from '../src/amap/route-parser.js';
import { EvenHubHudRenderer } from '../src/hud/even-hub-renderer.js';
import { HudViewModel } from '../src/hud/view-model.js';
import { RerouteController } from '../src/navigation/reroute-controller.js';
import { createPosition, RouteTracker } from '../src/navigation/route-tracker.js';

const FIXTURE_BASE = new URL('../../test-fixtures/walk/', import.meta.url);
const ORIGIN = Object.freeze({ lng: 120, lat: 30 });

export async function loadSimulationFixtures() {
  const [routeResponse, rerouteResponse, trajectories] = await Promise.all([
    readJson('pre-release-route.synthetic.json'),
    readJson('pre-release-reroute.synthetic.json'),
    readJson('trajectories.synthetic.json'),
  ]);
  const parser = new AMapRouteParser();
  return Object.freeze({
    route: parser.parse(routeResponse),
    rerouteRoute: parser.parse(rerouteResponse),
    trajectories,
  });
}

export function toSyntheticPosition(point) {
  const lat = ORIGIN.lat + point.northM / 111_320;
  const lng = ORIGIN.lng + point.eastM / (111_320 * Math.cos(ORIGIN.lat * Math.PI / 180));
  return createPosition({
    lng,
    lat,
    datum: 'GCJ-02',
    timestamp: point.timestampMs,
    accuracyM: point.accuracyM,
  });
}

export async function runScenario(name, { print = false } = {}) {
  const fixtures = await loadSimulationFixtures();
  const trajectory = fixtures.trajectories[name];
  if (!Array.isArray(trajectory)) throw new Error(`未知模拟轨迹：${name}`);

  const bridgeCalls = [];
  const bridge = createSdkMock(bridgeCalls);
  const renderer = new EvenHubHudRenderer({ bridge, bitmapFactory: key => `synthetic-bitmap-${key}` });
  const tracker = new RouteTracker(fixtures.route);
  let rerouteCalls = 0;
  const controller = new RerouteController({
    tracker,
    clock: () => tracker.lastPosition?.timestamp ?? 0,
    requestRoute: async () => {
      rerouteCalls += 1;
      return fixtures.rerouteRoute;
    },
  });
  const frames = [];

  for (const [index, point] of trajectory.entries()) {
    const position = toSyntheticPosition(point);
    let snapshot = tracker.update(position);
    let model = HudViewModel.fromSnapshot(snapshot, { route: tracker.route, destinationName: '测试终点' });
    if (index === 0) await renderer.enter(model);
    else await renderer.update(model);

    const frame = {
      index,
      timestampMs: point.timestampMs,
      relativeEastM: point.eastM,
      relativeNorthM: point.northM,
      stepIndex: snapshot.stepIndex,
      distanceToManeuverM: snapshot.distanceToManeuverM,
      offRouteDistanceM: snapshot.offRouteDistanceM,
      offRouteDurationMs: snapshot.diagnostics?.offRouteDurationMs ?? 0,
      rerouteNeeded: snapshot.rerouteNeeded,
      arrived: snapshot.arrived,
      hud: model,
      sdkCallCount: bridgeCalls.length,
    };
    frames.push(frame);
    if (print) printFrame(name, frame);

    if (snapshot.rerouteNeeded) {
      const operation = controller.handleSnapshot(snapshot, { origin: position });
      const reroutingSnapshot = tracker.getSnapshot();
      const reroutingModel = HudViewModel.fromSnapshot(reroutingSnapshot, {
        route: tracker.route,
        destinationName: '测试终点',
      });
      await renderer.update(reroutingModel);
      const result = await operation;
      snapshot = result.snapshot;
      model = HudViewModel.fromSnapshot(snapshot, { route: tracker.route, destinationName: '测试终点' });
      await renderer.update(model);
    }
  }

  return Object.freeze({
    name,
    frames: Object.freeze(frames),
    tracker,
    rerouteCalls,
    bridgeCalls: Object.freeze(bridgeCalls),
  });
}

function createSdkMock(calls) {
  return {
    async rebuildPageContainer(payload) {
      calls.push({ type: 'rebuild', payload });
      return true;
    },
    async updateImageRawData(payload) {
      calls.push({ type: 'image', payload: { ...payload, imageData: '[synthetic-bitmap]' } });
      return true;
    },
    async textContainerUpgrade(payload) {
      calls.push({ type: 'text', payload });
      return true;
    },
  };
}

function printFrame(name, frame) {
  const offset = `相对(${frame.relativeEastM}m东, ${frame.relativeNorthM}m北)`;
  console.log([
    `[${name}] t=${frame.timestampMs}ms`,
    offset,
    `step=${frame.stepIndex}`,
    `动作距离=${Math.round(frame.distanceToManeuverM)}m`,
    `偏航=${Math.round(frame.offRouteDistanceM ?? 0)}m/${frame.offRouteDurationMs}ms`,
    `HUD=${frame.hud.distanceText}|${frame.hud.currentText}|${frame.hud.nextText}`,
  ].join(' · '));
}

async function readJson(name) {
  return JSON.parse(await readFile(new URL(name, FIXTURE_BASE), 'utf8'));
}

async function main() {
  const requested = process.argv.slice(2).filter(arg => !arg.startsWith('-'));
  const names = requested.length > 0
    ? requested
    : ['normal-turns', 'off-route-then-reroute', 'arrival'];
  for (const name of names) {
    const result = await runScenario(name, { print: true });
    console.log(`✓ ${name}: ${result.frames.length} 点，重算 ${result.rerouteCalls} 次，SDK mock ${result.bridgeCalls.length} 次更新`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(`模拟失败：${error.message}`);
    process.exitCode = 1;
  });
}
