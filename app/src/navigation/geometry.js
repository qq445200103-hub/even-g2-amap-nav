import { CoordinateDatum, createCoordinate } from '../geo/coordinate.js';

const EARTH_RADIUS_M = 6_371_000;
const DEG_TO_RAD = Math.PI / 180;

function toLocalMeters(point, referenceLatRad) {
  return {
    x: EARTH_RADIUS_M * point.lng * DEG_TO_RAD * Math.cos(referenceLatRad),
    y: EARTH_RADIUS_M * point.lat * DEG_TO_RAD,
  };
}

function toCoordinate(point, referenceLatRad) {
  return createCoordinate({
    lng: point.x / (EARTH_RADIUS_M * DEG_TO_RAD * Math.cos(referenceLatRad)),
    lat: point.y / (EARTH_RADIUS_M * DEG_TO_RAD),
    datum: CoordinateDatum.GCJ02,
  });
}

function distanceBetween(a, b) {
  const referenceLatRad = ((a.lat + b.lat) / 2) * DEG_TO_RAD;
  const localA = toLocalMeters(a, referenceLatRad);
  const localB = toLocalMeters(b, referenceLatRad);
  return Math.hypot(localB.x - localA.x, localB.y - localA.y);
}

function projectToSegment(position, start, end) {
  const referenceLatRad = ((position.lat + start.lat + end.lat) / 3) * DEG_TO_RAD;
  const point = toLocalMeters(position, referenceLatRad);
  const a = toLocalMeters(start, referenceLatRad);
  const b = toLocalMeters(end, referenceLatRad);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const fraction = lengthSquared === 0
    ? 0
    : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  const projected = {
    x: a.x + fraction * dx,
    y: a.y + fraction * dy,
  };

  return {
    distanceM: Math.hypot(point.x - projected.x, point.y - projected.y),
    fraction,
    closestPoint: toCoordinate(projected, referenceLatRad),
  };
}

export function measurePolyline(polyline) {
  if (!Array.isArray(polyline) || polyline.length < 2) {
    return 0;
  }

  let total = 0;
  for (let index = 1; index < polyline.length; index += 1) {
    total += distanceBetween(polyline[index - 1], polyline[index]);
  }
  return total;
}

export function projectPositionOnPolyline(position, polyline) {
  if (!Array.isArray(polyline) || polyline.length === 0) {
    return null;
  }

  if (polyline.length === 1) {
    return {
      distanceM: distanceBetween(position, polyline[0]),
      alongM: 0,
      totalLengthM: 0,
      segmentIndex: 0,
      fraction: 0,
      closestPoint: polyline[0],
    };
  }

  let best = null;
  let traversedM = 0;
  for (let index = 0; index < polyline.length - 1; index += 1) {
    const start = polyline[index];
    const end = polyline[index + 1];
    const segmentLengthM = distanceBetween(start, end);
    const projection = projectToSegment(position, start, end);
    const candidate = {
      ...projection,
      alongM: traversedM + projection.fraction * segmentLengthM,
      segmentIndex: index,
    };
    if (!best || candidate.distanceM < best.distanceM) {
      best = candidate;
    }
    traversedM += segmentLengthM;
  }

  return {
    ...best,
    totalLengthM: traversedM,
  };
}

function normalizeStepPolyline(step) {
  if (Array.isArray(step.polyline) && step.polyline.length > 0) {
    return step.polyline;
  }
  return [step.start, step.end].filter(Boolean);
}

export function buildRouteGeometry(route) {
  let routeOffsetM = 0;
  const steps = route.steps.map((step) => {
    const polyline = normalizeStepPolyline(step);
    const lengthM = measurePolyline(polyline);
    const geometry = Object.freeze({
      stepIndex: step.index,
      polyline,
      lengthM,
      routeStartM: routeOffsetM,
      routeEndM: routeOffsetM + lengthM,
    });
    routeOffsetM += lengthM;
    return geometry;
  });

  return Object.freeze({
    steps: Object.freeze(steps),
    totalLengthM: routeOffsetM,
    destination: steps.at(-1)?.polyline.at(-1) ?? route.polyline.at(-1) ?? null,
  });
}

export function projectPositionOnStep(position, stepGeometry) {
  const projection = projectPositionOnPolyline(position, stepGeometry.polyline);
  if (!projection) {
    return null;
  }
  return {
    ...projection,
    stepIndex: stepGeometry.stepIndex,
    routeAlongM: stepGeometry.routeStartM + projection.alongM,
    stepRemainingM: Math.max(0, stepGeometry.lengthM - projection.alongM),
  };
}

export function findClosestStepProjection(position, routeGeometry, stepIndexes) {
  let best = null;
  for (const stepIndex of stepIndexes) {
    const geometry = routeGeometry.steps[stepIndex];
    if (!geometry) {
      continue;
    }
    const projection = projectPositionOnStep(position, geometry);
    if (projection && (!best || projection.distanceM < best.distanceM)) {
      best = projection;
    }
  }
  return best;
}

export function distanceBetweenCoordinates(a, b) {
  return distanceBetween(a, b);
}
