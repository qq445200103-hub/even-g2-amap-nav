import { readFile } from 'node:fs/promises';

import { createGcj02Coordinate } from '../src/geo/coordinate.js';
import { createRoute, createStep } from '../src/amap/route-model.js';
import { createHudRouteModel } from '../src/hud/route-geometry-model.js';
import { buildHudRouteGeometry } from '../src/hud/route-geometry-pipeline.js';
import { createHudBitmapFrame } from '../src/hud/bitmap-frame.js';

const EARTH_RADIUS_M = 6_371_000;
const SYNTHETIC_REFERENCE = Object.freeze({ lng: 116.3, lat: 30 });
const fixtureUrl = new URL('../../test-fixtures/hud/bitmap-scenarios.json', import.meta.url);

export async function loadHudBitmapFixtures() {
  return JSON.parse(await readFile(fixtureUrl, 'utf8'));
}

export function buildHudBitmapFixture(scenario) {
  const steps = scenario.steps.map((step, index) => createStep({
    index,
    instruction: step.instruction,
    orientation: '',
    roadName: step.roadName,
    distanceM: 0,
    durationS: 0,
    action: '',
    assistantAction: '',
    walkType: '',
    maneuver: step.maneuver,
    polyline: step.pointsM.map(([eastM, northM]) => coordinateAt(eastM, northM)),
    start: null,
    end: null,
  }));
  const route = createRoute({
    totalDistanceM: 0,
    totalDurationS: 0,
    polyline: steps.flatMap(step => step.polyline),
    steps,
  });
  const model = createHudRouteModel(route);
  const positionCoordinate = coordinateAt(...scenario.positionM);
  const geometry = buildHudRouteGeometry(model, {
    ...positionCoordinate,
    timestamp: 1_000,
    accuracyM: 3,
  });
  return Object.freeze({
    id: scenario.id,
    label: scenario.label,
    model,
    geometry,
    frame: createHudBitmapFrame(model, geometry),
  });
}

function coordinateAt(eastM, northM) {
  const latitudeRadians = SYNTHETIC_REFERENCE.lat * Math.PI / 180;
  return createGcj02Coordinate(
    SYNTHETIC_REFERENCE.lng
      + eastM / (EARTH_RADIUS_M * Math.cos(latitudeRadians)) * 180 / Math.PI,
    SYNTHETIC_REFERENCE.lat + northM / EARTH_RADIUS_M * 180 / Math.PI,
  );
}
