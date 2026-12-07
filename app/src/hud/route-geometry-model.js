import { CoordinateDatum, coordinateCacheKey } from '../geo/coordinate.js';
import { Maneuver } from '../amap/route-model.js';

/**
 * @typedef {object} RouteStepRef
 * @property {number} stepIndex
 * @property {string} maneuver
 * @property {string} instruction
 */

/**
 * A unique, validated GCJ-02 point used by the future HUD route renderer.
 * @typedef {object} RoutePoint
 * @property {number} pointIndex
 * @property {number} lng
 * @property {number} lat
 * @property {'GCJ-02'} datum
 * @property {readonly RouteStepRef[]} stepRefs
 */

/**
 * Geometry metadata kept in the same order as the existing Route.steps array.
 * @typedef {object} HudRouteStep
 * @property {number} stepIndex
 * @property {string} maneuver
 * @property {string} instruction
 * @property {string} roadName
 * @property {readonly number[]} pointIndexes
 */

/**
 * @typedef {object} RouteGeometry
 * @property {readonly RoutePoint[]} points
 * @property {readonly object[]} segments
 * @property {readonly HudRouteStep[]} steps
 * @property {{minLng:number,minLat:number,maxLng:number,maxLat:number}|null} bounds
 */

/**
 * Pure data contract between the current AMap Route and a future renderer.
 * @typedef {object} HudRouteModel
 * @property {1} schemaVersion
 * @property {'amap-walking'} source
 * @property {number} totalDistanceM
 * @property {number} totalDurationS
 * @property {RouteGeometry} geometry
 */

/**
 * Convert the existing internal Route into renderer-independent HUD data.
 * Invalid points are ignored. The function performs no network or SDK calls.
 *
 * @param {object} route
 * @returns {HudRouteModel}
 */
export function createHudRouteModel(route) {
  if (!route || !Array.isArray(route.steps)) {
    throw new TypeError('HudRouteModel 需要 Route.steps 数组');
  }

  return Object.freeze({
    schemaVersion: 1,
    source: 'amap-walking',
    totalDistanceM: nonNegativeNumber(route.totalDistanceM),
    totalDurationS: nonNegativeNumber(route.totalDurationS),
    geometry: createRouteGeometry(route.steps),
  });
}

/**
 * @param {readonly object[]} routeSteps
 * @returns {RouteGeometry}
 */
export function createRouteGeometry(routeSteps) {
  if (!Array.isArray(routeSteps)) {
    throw new TypeError('RouteGeometry 需要 RouteStep 数组');
  }

  const pointDrafts = [];
  const pointIndexByKey = new Map();
  const segments = [];
  const steps = [];

  routeSteps.forEach((rawStep, arrayIndex) => {
    const stepIndex = normalizeStepIndex(rawStep?.index, arrayIndex);
    const maneuver = normalizeManeuver(rawStep?.maneuver);
    const instruction = text(rawStep?.instruction);
    const roadName = text(rawStep?.roadName);
    const stepRef = Object.freeze({ stepIndex, maneuver, instruction });
    const pointIndexes = [];
    let previousKey = null;

    for (const rawPoint of Array.isArray(rawStep?.polyline) ? rawStep.polyline : []) {
      const point = normalizeGcj02Point(rawPoint);
      if (!point) continue;
      const key = coordinateCacheKey(point);
      if (key === previousKey) continue;
      previousKey = key;

      let pointIndex = pointIndexByKey.get(key);
      if (pointIndex === undefined) {
        pointIndex = pointDrafts.length;
        pointIndexByKey.set(key, pointIndex);
        pointDrafts.push({ ...point, pointIndex, stepRefs: [] });
      }

      const refs = pointDrafts[pointIndex].stepRefs;
      if (!refs.some(ref => ref.stepIndex === stepIndex)) refs.push(stepRef);
      pointIndexes.push(pointIndex);
    }

    for (let index = 1; index < pointIndexes.length; index += 1) {
      const fromPointIndex = pointIndexes[index - 1];
      const toPointIndex = pointIndexes[index];
      if (fromPointIndex === toPointIndex) continue;
      segments.push(Object.freeze({
        fromPointIndex,
        toPointIndex,
        stepIndex,
        maneuver,
        instruction,
      }));
    }

    steps.push(Object.freeze({
      stepIndex,
      maneuver,
      instruction,
      roadName,
      pointIndexes: Object.freeze(pointIndexes),
    }));
  });

  const points = pointDrafts.map(draft => Object.freeze({
    pointIndex: draft.pointIndex,
    lng: draft.lng,
    lat: draft.lat,
    datum: draft.datum,
    stepRefs: Object.freeze([...draft.stepRefs]),
  }));

  return Object.freeze({
    points: Object.freeze(points),
    segments: Object.freeze(segments),
    steps: Object.freeze(steps),
    bounds: createBounds(points),
  });
}

/**
 * Return the same current/next step identity consumed by the existing text HUD.
 *
 * @param {HudRouteModel} model
 * @param {number} stepIndex
 */
export function selectHudRouteStepContext(model, stepIndex) {
  const steps = model?.geometry?.steps;
  if (!Array.isArray(steps)) throw new TypeError('无效的 HudRouteModel');
  const currentPosition = steps.findIndex(step => step.stepIndex === Number(stepIndex));
  return Object.freeze({
    currentStep: currentPosition >= 0 ? steps[currentPosition] : null,
    nextStep: currentPosition >= 0 ? steps[currentPosition + 1] ?? null : null,
  });
}

function normalizeGcj02Point(rawPoint) {
  if (!rawPoint || rawPoint.datum !== CoordinateDatum.GCJ02) return null;
  const lng = Number(rawPoint.lng);
  const lat = Number(rawPoint.lat);
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) return null;
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) return null;
  return { lng, lat, datum: CoordinateDatum.GCJ02 };
}

function normalizeStepIndex(value, fallback) {
  const number = Number(value);
  return Number.isInteger(number) && number >= 0 ? number : fallback;
}

function normalizeManeuver(value) {
  return Object.values(Maneuver).includes(value) ? value : Maneuver.UNKNOWN;
}

function text(value) {
  return value === undefined || value === null ? '' : String(value);
}

function nonNegativeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function createBounds(points) {
  if (points.length === 0) return null;
  return Object.freeze(points.reduce((bounds, point) => ({
    minLng: Math.min(bounds.minLng, point.lng),
    minLat: Math.min(bounds.minLat, point.lat),
    maxLng: Math.max(bounds.maxLng, point.lng),
    maxLat: Math.max(bounds.maxLat, point.lat),
  }), {
    minLng: Number.POSITIVE_INFINITY,
    minLat: Number.POSITIVE_INFINITY,
    maxLng: Number.NEGATIVE_INFINITY,
    maxLat: Number.NEGATIVE_INFINITY,
  }));
}
