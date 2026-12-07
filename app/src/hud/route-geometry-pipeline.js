import { CoordinateDatum } from '../geo/coordinate.js';
import { Maneuver } from '../amap/route-model.js';
import { resolveHudRouteGeometryConfig } from './route-geometry-constants.js';

const EARTH_RADIUS_M = 6_371_000;
const DEGREES_TO_RADIANS = Math.PI / 180;
const RADIANS_TO_DEGREES = 180 / Math.PI;
const GEOMETRY_EPSILON = 1e-6;

const KEY_MANEUVERS = new Set([
  Maneuver.LEFT,
  Maneuver.RIGHT,
  Maneuver.SLIGHT_LEFT,
  Maneuver.SLIGHT_RIGHT,
  Maneuver.UTURN,
  Maneuver.CROSSWALK,
  Maneuver.STAIRS,
  Maneuver.ARRIVE,
]);

/**
 * Build renderer-independent route geometry for one location update.
 *
 * The function has no retained state. Feed the returned `progress` object into
 * the next call as `previousProgress` to obtain deterministic jitter handling
 * and confirmed step transitions.
 *
 * @param {import('./route-geometry-model.js').HudRouteModel|object} model
 * @param {{lng:number,lat:number,datum:string,timestamp?:number,accuracyM?:number}} position
 * @param {{previousProgress?:object|null,config?:object}} [options]
 */
export function buildHudRouteGeometry(model, position, options = {}) {
  const config = resolveHudRouteGeometryConfig(options.config);
  const normalizedPosition = normalizePosition(position);
  const metricRoute = buildMetricRoute(model, normalizedPosition);
  const projection = selectProjection(
    metricRoute,
    options.previousProgress,
    config,
  );
  const progress = stabilizeProgress(
    metricRoute,
    projection,
    options.previousProgress,
    config,
  );
  const criticalTurns = collectCriticalTurns(metricRoute, config);
  const nextTurn = findNextTurn(criticalTurns, progress, metricRoute);
  const window = createLocalWindow(metricRoute.totalLengthM, progress.alongM, nextTurn, config);
  const previousBearing = finiteNumber(options.previousProgress?.bearing);
  const bearing = normalizeBearing(
    progress.isOffRoute && previousBearing !== null
      ? previousBearing
      : projection.bearing,
  );
  const rotation = createRotation(bearing);
  const clipped = clipRoute(metricRoute, window, criticalTurns, rotation, config);
  const simplified = simplifyRoutePath(clipped, config);
  const visibleNextTurn = nextTurn && nextTurn.routeAlongM <= window.endAlongM + GEOMETRY_EPSILON
    ? rotateRoutePoint(nextTurn, rotation)
    : null;
  const metricBounds = measureBounds(simplified.points, visibleNextTurn);
  const mapping = createHudMapping(metricBounds, config);
  const routePath = simplified.points.map(point => freezeMappedPoint(point, mapping));
  const currentMarker = Object.freeze({
    xM: 0,
    yM: 0,
    ...mapping.map(0, 0),
    offRouteDistanceM: progress.offRouteDistanceM,
    isOffRoute: progress.isOffRoute,
  });
  const nextTurnMarker = nextTurn
    ? freezeTurnMarker(nextTurn, visibleNextTurn, mapping)
    : null;
  const projectedViewPoint = rotation.rotate(projection.eastM, projection.northM);

  return Object.freeze({
    routePath: Object.freeze(routePath),
    currentMarker,
    nextTurnMarker,
    bounds: Object.freeze({
      meters: Object.freeze(metricBounds),
      hud: Object.freeze({
        left: config.safeMarginPx,
        top: config.safeMarginPx,
        right: config.viewportWidthPx - config.safeMarginPx,
        bottom: config.viewportHeightPx - config.safeMarginPx,
        width: config.viewportWidthPx,
        height: config.viewportHeightPx,
        yAxis: 'down',
      }),
    }),
    scale: Object.freeze({
      pixelsPerMeter: mapping.pixelsPerMeter,
      metersPerPixel: 1 / mapping.pixelsPerMeter,
      preserveAspectRatio: true,
    }),
    bearing,
    progress: Object.freeze({
      ...progress,
      bearing,
      projectedPoint: Object.freeze({
        xM: projectedViewPoint.xM,
        yM: projectedViewPoint.yM,
        routeAlongM: projection.routeAlongM,
      }),
    }),
    window: Object.freeze(window),
    reference: Object.freeze({
      datum: CoordinateDatum.GCJ02,
      kind: 'current-position-local-origin',
      eastAxis: 'right-before-bearing-rotation',
      northAxis: 'up-before-bearing-rotation',
    }),
    simplification: Object.freeze({
      toleranceM: config.simplifyToleranceM,
      inputPointCount: clipped.length,
      outputPointCount: routePath.length,
    }),
  });
}

function normalizePosition(position) {
  const lng = Number(position?.lng);
  const lat = Number(position?.lat);
  if (position?.datum !== CoordinateDatum.GCJ02) {
    throw new TypeError('HUD 路线几何只接受已转换的 GCJ-02 当前位置');
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new TypeError('当前位置经度无效');
  }
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new TypeError('当前位置纬度无效');
  }
  return Object.freeze({ lng, lat, datum: CoordinateDatum.GCJ02 });
}

function buildMetricRoute(model, position) {
  const geometry = model?.geometry;
  if (!geometry || !Array.isArray(geometry.points) || !Array.isArray(geometry.steps)) {
    throw new TypeError('HUD 路线几何需要有效的 HudRouteModel');
  }
  if (geometry.points.length === 0) {
    throw new TypeError('HUD 路线不包含可用坐标点');
  }

  const latitudeRadians = position.lat * DEGREES_TO_RADIANS;
  const longitudeScale = EARTH_RADIUS_M * Math.cos(latitudeRadians) * DEGREES_TO_RADIANS;
  const latitudeScale = EARTH_RADIUS_M * DEGREES_TO_RADIANS;
  const points = geometry.points.map(point => Object.freeze({
    pointIndex: point.pointIndex,
    eastM: (Number(point.lng) - position.lng) * longitudeScale,
    northM: (Number(point.lat) - position.lat) * latitudeScale,
  }));
  const pointByIndex = new Map(points.map(point => [point.pointIndex, point]));
  const stepByIndex = new Map();
  const segments = [];
  const pointOccurrences = [];
  let totalLengthM = 0;

  geometry.steps.forEach((step, stepPosition) => {
    const pointIndexes = Array.isArray(step.pointIndexes) ? step.pointIndexes : [];
    const firstPoint = pointByIndex.get(pointIndexes[0]) ?? null;
    const stepDraft = {
      stepIndex: step.stepIndex,
      stepPosition,
      maneuver: step.maneuver,
      instruction: step.instruction,
      roadName: step.roadName,
      startAlongM: totalLengthM,
      endAlongM: totalLengthM,
      firstPoint,
      firstSegmentIndex: null,
      lastSegmentIndex: null,
    };
    stepByIndex.set(step.stepIndex, stepDraft);

    if (firstPoint) {
      pointOccurrences.push(Object.freeze({
        ...firstPoint,
        routeAlongM: totalLengthM,
        stepIndex: step.stepIndex,
        maneuver: step.maneuver,
        instruction: step.instruction,
      }));
    }

    for (let index = 1; index < pointIndexes.length; index += 1) {
      const from = pointByIndex.get(pointIndexes[index - 1]);
      const to = pointByIndex.get(pointIndexes[index]);
      if (!from || !to) continue;
      const lengthM = Math.hypot(to.eastM - from.eastM, to.northM - from.northM);
      if (lengthM <= GEOMETRY_EPSILON) continue;

      const segment = Object.freeze({
        segmentIndex: segments.length,
        from,
        to,
        lengthM,
        startAlongM: totalLengthM,
        endAlongM: totalLengthM + lengthM,
        stepIndex: step.stepIndex,
        stepPosition,
        maneuver: step.maneuver,
        instruction: step.instruction,
      });
      if (stepDraft.firstSegmentIndex === null) stepDraft.firstSegmentIndex = segment.segmentIndex;
      stepDraft.lastSegmentIndex = segment.segmentIndex;
      segments.push(segment);
      totalLengthM += lengthM;
      pointOccurrences.push(Object.freeze({
        ...to,
        routeAlongM: totalLengthM,
        stepIndex: step.stepIndex,
        maneuver: step.maneuver,
        instruction: step.instruction,
      }));
    }
    stepDraft.endAlongM = totalLengthM;
  });

  const steps = geometry.steps.map(step => Object.freeze(stepByIndex.get(step.stepIndex)));
  return Object.freeze({
    points: Object.freeze(points),
    segments: Object.freeze(segments),
    steps: Object.freeze(steps),
    stepByIndex,
    pointOccurrences: Object.freeze(pointOccurrences),
    totalLengthM,
  });
}

function selectProjection(route, previousProgress, config) {
  const candidates = route.segments.map(segment => projectOriginToSegment(segment));
  if (candidates.length === 0) {
    const nearestPoint = route.pointOccurrences.reduce((best, point) => {
      const distanceM = Math.hypot(point.eastM, point.northM);
      if (!best || distanceM < best.distanceM) return { point, distanceM };
      return best;
    }, null);
    if (!nearestPoint) throw new TypeError('HUD 路线不包含可投影的几何');
    return Object.freeze({
      eastM: nearestPoint.point.eastM,
      northM: nearestPoint.point.northM,
      distanceM: nearestPoint.distanceM,
      routeAlongM: nearestPoint.point.routeAlongM,
      stepIndex: nearestPoint.point.stepIndex,
      segmentIndex: null,
      bearing: 0,
    });
  }

  const nearest = candidates.reduce((best, candidate) => (
    !best || compareProjection(candidate, best) < 0 ? candidate : best
  ), null);
  const previousAlongM = finiteNumber(previousProgress?.alongM);
  if (previousAlongM === null) return nearest;

  const continuityCandidates = candidates.filter(candidate => (
    candidate.distanceM <= nearest.distanceM + config.projectionDistanceSlackM
    && Math.abs(candidate.routeAlongM - previousAlongM) <= config.projectionContinuityWindowM
  ));
  if (continuityCandidates.length === 0) return nearest;

  return continuityCandidates.reduce((best, candidate) => {
    if (!best) return candidate;
    const candidateDelta = Math.abs(candidate.routeAlongM - previousAlongM);
    const bestDelta = Math.abs(best.routeAlongM - previousAlongM);
    if (Math.abs(candidateDelta - bestDelta) > GEOMETRY_EPSILON) {
      return candidateDelta < bestDelta ? candidate : best;
    }
    return compareProjection(candidate, best) < 0 ? candidate : best;
  }, null);
}

function projectOriginToSegment(segment) {
  const dx = segment.to.eastM - segment.from.eastM;
  const dy = segment.to.northM - segment.from.northM;
  const lengthSquared = dx * dx + dy * dy;
  const fraction = clamp(
    -(segment.from.eastM * dx + segment.from.northM * dy) / lengthSquared,
    0,
    1,
  );
  const eastM = segment.from.eastM + dx * fraction;
  const northM = segment.from.northM + dy * fraction;
  return Object.freeze({
    eastM,
    northM,
    distanceM: Math.hypot(eastM, northM),
    routeAlongM: segment.startAlongM + segment.lengthM * fraction,
    stepIndex: segment.stepIndex,
    stepPosition: segment.stepPosition,
    segmentIndex: segment.segmentIndex,
    bearing: bearingDegrees(dx, dy),
  });
}

function compareProjection(left, right) {
  if (Math.abs(left.distanceM - right.distanceM) > GEOMETRY_EPSILON) {
    return left.distanceM - right.distanceM;
  }
  return left.routeAlongM - right.routeAlongM;
}

function stabilizeProgress(route, projection, previousProgress, config) {
  const previousAlongM = finiteNumber(previousProgress?.alongM);
  const previousMaxAlongM = finiteNumber(previousProgress?.maxAlongM) ?? previousAlongM;
  const isOffRoute = projection.distanceM > config.offRouteThresholdM;
  let alongM = projection.routeAlongM;
  let maxAlongM = projection.routeAlongM;
  if (previousAlongM !== null) {
    if (isOffRoute) {
      alongM = previousAlongM;
      maxAlongM = previousMaxAlongM;
    } else {
      maxAlongM = Math.max(previousMaxAlongM, projection.routeAlongM);
      alongM = Math.max(
        projection.routeAlongM,
        maxAlongM - config.progressRollbackToleranceM,
      );
    }
  }
  alongM = clamp(alongM, 0, route.totalLengthM);
  maxAlongM = clamp(maxAlongM, 0, route.totalLengthM);

  const projectedStepIndex = projection.stepIndex;
  const previousStepIndex = route.stepByIndex.has(previousProgress?.stepIndex)
    ? previousProgress.stepIndex
    : null;
  let stepIndex = previousStepIndex ?? projectedStepIndex;
  let candidateStepIndex = null;
  let stepSwitchConfirmationCount = 0;

  if (previousStepIndex !== null && projectedStepIndex !== undefined) {
    const previousStep = route.stepByIndex.get(previousStepIndex);
    const projectedStep = route.stepByIndex.get(projectedStepIndex);
    if (projectedStep.stepPosition > previousStep.stepPosition && !isOffRoute) {
      const advancedIntoStepM = projection.routeAlongM - projectedStep.startAlongM;
      if (advancedIntoStepM + GEOMETRY_EPSILON >= config.stepSwitchAdvanceM) {
        candidateStepIndex = projectedStepIndex;
        stepSwitchConfirmationCount = previousProgress?.candidateStepIndex === projectedStepIndex
          ? Math.max(0, Number(previousProgress?.stepSwitchConfirmationCount) || 0) + 1
          : 1;
        if (stepSwitchConfirmationCount >= config.stepSwitchConfirmationCount) {
          stepIndex = projectedStepIndex;
          candidateStepIndex = null;
          stepSwitchConfirmationCount = 0;
        }
      }
    }
  }

  return {
    rawAlongM: projection.routeAlongM,
    alongM,
    maxAlongM,
    totalLengthM: route.totalLengthM,
    offRouteDistanceM: projection.distanceM,
    isOffRoute,
    projectedStepIndex,
    stepIndex,
    candidateStepIndex,
    stepSwitchConfirmationCount,
  };
}

function collectCriticalTurns(route, config) {
  const turns = [];
  for (let index = 1; index < route.segments.length; index += 1) {
    const before = route.segments[index - 1];
    const after = route.segments[index];
    if (!segmentsTouch(before, after)) continue;
    const beforeBearing = bearingDegrees(
      before.to.eastM - before.from.eastM,
      before.to.northM - before.from.northM,
    );
    const afterBearing = bearingDegrees(
      after.to.eastM - after.from.eastM,
      after.to.northM - after.from.northM,
    );
    const angleDeg = bearingDifference(beforeBearing, afterBearing);
    const isStepBoundary = before.stepIndex !== after.stepIndex;
    const isExplicitManeuver = KEY_MANEUVERS.has(after.maneuver);
    if (!isExplicitManeuver && angleDeg < config.criticalTurnAngleDeg) continue;

    turns.push(Object.freeze({
      eastM: after.from.eastM,
      northM: after.from.northM,
      routeAlongM: after.startAlongM,
      stepIndex: after.stepIndex,
      maneuver: after.maneuver,
      instruction: after.instruction,
      angleDeg,
      preserveReason: isStepBoundary ? 'step-boundary' : 'geometry-turn',
    }));
  }
  return Object.freeze(turns);
}

function findNextTurn(turns, progress, route) {
  const currentStep = route.stepByIndex.get(progress.stepIndex);
  return turns.find(turn => {
    if (turn.routeAlongM <= progress.alongM + GEOMETRY_EPSILON) return false;
    const turnStep = route.stepByIndex.get(turn.stepIndex);
    return !currentStep || !turnStep || turnStep.stepPosition >= currentStep.stepPosition;
  }) ?? null;
}

function createLocalWindow(totalLengthM, alongM, nextTurn, config) {
  const startAlongM = Math.max(0, alongM - config.lookBehindM);
  const hardEndAlongM = Math.min(totalLengthM, alongM + config.maximumLookAheadM);
  let endAlongM = hardEndAlongM;
  if (nextTurn) {
    const desiredEndM = Math.max(
      alongM + config.minimumLookAheadM,
      nextTurn.routeAlongM + config.afterTurnContextM,
    );
    endAlongM = Math.min(hardEndAlongM, desiredEndM);
  }
  return {
    startAlongM,
    endAlongM: Math.max(startAlongM, endAlongM),
    lookBehindM: alongM - startAlongM,
    lookAheadM: Math.max(0, endAlongM - alongM),
    maximumLookAheadM: config.maximumLookAheadM,
  };
}

function clipRoute(route, window, criticalTurns, rotation, config) {
  const output = [];
  let previousSegment = null;
  for (const segment of route.segments) {
    if (segment.endAlongM < window.startAlongM - GEOMETRY_EPSILON) continue;
    if (segment.startAlongM > window.endAlongM + GEOMETRY_EPSILON) break;
    const overlapStartM = Math.max(window.startAlongM, segment.startAlongM);
    const overlapEndM = Math.min(window.endAlongM, segment.endAlongM);
    if (overlapEndM < overlapStartM + GEOMETRY_EPSILON) continue;
    const startFraction = (overlapStartM - segment.startAlongM) / segment.lengthM;
    const endFraction = (overlapEndM - segment.startAlongM) / segment.lengthM;
    const startPoint = interpolateSegment(segment, startFraction, overlapStartM);
    const endPoint = interpolateSegment(segment, endFraction, overlapEndM);
    const connected = previousSegment
      && segmentsTouch(previousSegment, segment)
      && Math.abs(output.at(-1).routeAlongM - startPoint.routeAlongM) <= GEOMETRY_EPSILON;

    if (!connected) {
      output.push(toPathPoint(startPoint, rotation, true, 'window-edge'));
    } else if (previousSegment.stepIndex !== segment.stepIndex) {
      output[output.length - 1] = {
        ...output.at(-1),
        preserveReason: 'step-boundary',
      };
    }

    const turn = findTurnAtAlong(criticalTurns, endPoint.routeAlongM);
    output.push(toPathPoint(
      endPoint,
      rotation,
      false,
      turn?.preserveReason
        ?? (Math.abs(endPoint.routeAlongM - window.endAlongM) <= GEOMETRY_EPSILON
          ? 'window-edge'
          : null),
    ));
    previousSegment = segment;
  }

  if (output.length === 0 && route.pointOccurrences.length > 0) {
    const point = route.pointOccurrences[0];
    output.push(toPathPoint(point, rotation, true, 'short-route'));
  }
  markGeometryTurns(output, config.criticalTurnAngleDeg);
  return output;
}

function interpolateSegment(segment, fraction, routeAlongM) {
  return {
    eastM: segment.from.eastM + (segment.to.eastM - segment.from.eastM) * fraction,
    northM: segment.from.northM + (segment.to.northM - segment.from.northM) * fraction,
    routeAlongM,
    stepIndex: segment.stepIndex,
    maneuver: segment.maneuver,
    instruction: segment.instruction,
  };
}

function toPathPoint(point, rotation, moveTo, preserveReason) {
  const rotated = rotation.rotate(point.eastM, point.northM);
  return {
    routeAlongM: point.routeAlongM,
    stepIndex: point.stepIndex,
    maneuver: point.maneuver,
    instruction: point.instruction,
    xM: rotated.xM,
    yM: rotated.yM,
    moveTo,
    preserveReason,
  };
}

function markGeometryTurns(points, thresholdDeg) {
  for (let index = 1; index < points.length - 1; index += 1) {
    const before = points[index - 1];
    const current = points[index];
    const after = points[index + 1];
    if (current.moveTo || after.moveTo || current.preserveReason) continue;
    const beforeBearing = bearingDegrees(
      current.xM - before.xM,
      current.yM - before.yM,
    );
    const afterBearing = bearingDegrees(
      after.xM - current.xM,
      after.yM - current.yM,
    );
    if (bearingDifference(beforeBearing, afterBearing) >= thresholdDeg) {
      points[index] = { ...current, preserveReason: 'geometry-turn' };
    }
  }
}

function simplifyRoutePath(points, config) {
  if (points.length <= 2 || config.simplifyToleranceM <= 0) {
    return { points };
  }
  const groups = [];
  let group = [];
  points.forEach(point => {
    if (point.moveTo && group.length > 0) {
      groups.push(group);
      group = [];
    }
    group.push(point);
  });
  if (group.length > 0) groups.push(group);

  const simplified = groups.flatMap(path => simplifyPathGroup(path, config.simplifyToleranceM));
  return { points: simplified };
}

function simplifyPathGroup(points, toleranceM) {
  if (points.length <= 2) return points;
  const anchors = [0];
  for (let index = 1; index < points.length - 1; index += 1) {
    if (points[index].preserveReason) anchors.push(index);
  }
  anchors.push(points.length - 1);
  const keep = new Set(anchors);
  for (let index = 1; index < anchors.length; index += 1) {
    collectRdpIndexes(points, anchors[index - 1], anchors[index], toleranceM, keep);
  }
  return [...keep]
    .sort((left, right) => left - right)
    .map((pointIndex, outputIndex) => ({
      ...points[pointIndex],
      moveTo: outputIndex === 0,
    }));
}

function collectRdpIndexes(points, startIndex, endIndex, toleranceM, keep) {
  if (endIndex <= startIndex + 1) return;
  let furthestIndex = -1;
  let furthestDistanceM = 0;
  for (let index = startIndex + 1; index < endIndex; index += 1) {
    const distanceM = pointToSegmentDistance(points[index], points[startIndex], points[endIndex]);
    if (distanceM > furthestDistanceM) {
      furthestDistanceM = distanceM;
      furthestIndex = index;
    }
  }
  if (furthestIndex >= 0 && furthestDistanceM > toleranceM) {
    keep.add(furthestIndex);
    collectRdpIndexes(points, startIndex, furthestIndex, toleranceM, keep);
    collectRdpIndexes(points, furthestIndex, endIndex, toleranceM, keep);
  }
}

function pointToSegmentDistance(point, from, to) {
  const dx = to.xM - from.xM;
  const dy = to.yM - from.yM;
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= GEOMETRY_EPSILON) return Math.hypot(point.xM - from.xM, point.yM - from.yM);
  const fraction = clamp(
    ((point.xM - from.xM) * dx + (point.yM - from.yM) * dy) / lengthSquared,
    0,
    1,
  );
  return Math.hypot(
    point.xM - (from.xM + dx * fraction),
    point.yM - (from.yM + dy * fraction),
  );
}

function rotateRoutePoint(point, rotation) {
  const rotated = rotation.rotate(point.eastM, point.northM);
  return { ...point, xM: rotated.xM, yM: rotated.yM };
}

function createRotation(bearing) {
  const radians = bearing * DEGREES_TO_RADIANS;
  const sine = Math.sin(radians);
  const cosine = Math.cos(radians);
  return Object.freeze({
    rotate(eastM, northM) {
      return {
        xM: eastM * cosine - northM * sine,
        yM: eastM * sine + northM * cosine,
      };
    },
  });
}

function measureBounds(routePath, nextTurn) {
  const points = [
    ...routePath.map(point => ({ xM: point.xM, yM: point.yM })),
    { xM: 0, yM: 0 },
  ];
  if (nextTurn) points.push({ xM: nextTurn.xM, yM: nextTurn.yM });
  const bounds = points.reduce((result, point) => ({
    minX: Math.min(result.minX, point.xM),
    minY: Math.min(result.minY, point.yM),
    maxX: Math.max(result.maxX, point.xM),
    maxY: Math.max(result.maxY, point.yM),
  }), {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  });
  return {
    ...bounds,
    widthM: bounds.maxX - bounds.minX,
    heightM: bounds.maxY - bounds.minY,
  };
}

function createHudMapping(bounds, config) {
  const drawableWidthPx = config.viewportWidthPx - config.safeMarginPx * 2;
  const drawableHeightPx = config.viewportHeightPx - config.safeMarginPx * 2;
  const effectiveWidthM = Math.max(bounds.widthM, config.minimumMetricSpanM);
  const effectiveHeightM = Math.max(bounds.heightM, config.minimumMetricSpanM);
  const pixelsPerMeter = Math.min(
    drawableWidthPx / effectiveWidthM,
    drawableHeightPx / effectiveHeightM,
  );
  const centerXM = (bounds.minX + bounds.maxX) / 2;
  const centerYM = (bounds.minY + bounds.maxY) / 2;
  const centerXPx = config.viewportWidthPx / 2;
  const centerYPx = config.viewportHeightPx / 2;
  return Object.freeze({
    pixelsPerMeter,
    map(xM, yM) {
      return {
        hudX: centerXPx + (xM - centerXM) * pixelsPerMeter,
        // Local yM is forward/up. HUD pixel Y grows downward.
        hudY: centerYPx - (yM - centerYM) * pixelsPerMeter,
      };
    },
  });
}

function freezeMappedPoint(point, mapping) {
  return Object.freeze({ ...point, ...mapping.map(point.xM, point.yM) });
}

function freezeTurnMarker(turn, visibleTurn, mapping) {
  if (!visibleTurn) {
    return Object.freeze({
      routeAlongM: turn.routeAlongM,
      stepIndex: turn.stepIndex,
      maneuver: turn.maneuver,
      instruction: turn.instruction,
      visible: false,
      xM: null,
      yM: null,
      hudX: null,
      hudY: null,
    });
  }
  return Object.freeze({
    routeAlongM: turn.routeAlongM,
    stepIndex: turn.stepIndex,
    maneuver: turn.maneuver,
    instruction: turn.instruction,
    visible: true,
    xM: visibleTurn.xM,
    yM: visibleTurn.yM,
    ...mapping.map(visibleTurn.xM, visibleTurn.yM),
  });
}

function findTurnAtAlong(turns, routeAlongM) {
  return turns.find(turn => Math.abs(turn.routeAlongM - routeAlongM) <= GEOMETRY_EPSILON) ?? null;
}

function segmentsTouch(before, after) {
  return Math.abs(before.endAlongM - after.startAlongM) <= GEOMETRY_EPSILON
    && Math.hypot(
      before.to.eastM - after.from.eastM,
      before.to.northM - after.from.northM,
    ) <= GEOMETRY_EPSILON;
}

function bearingDegrees(deltaEastM, deltaNorthM) {
  if (Math.hypot(deltaEastM, deltaNorthM) <= GEOMETRY_EPSILON) return 0;
  return normalizeBearing(Math.atan2(deltaEastM, deltaNorthM) * RADIANS_TO_DEGREES);
}

function normalizeBearing(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return (number % 360 + 360) % 360;
}

function bearingDifference(left, right) {
  const difference = Math.abs(normalizeBearing(left) - normalizeBearing(right));
  return Math.min(difference, 360 - difference);
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function clamp(value, minimum, maximum) {
  return Math.min(maximum, Math.max(minimum, value));
}
