import { createGcj02Coordinate, coordinateCacheKey } from '../geo/coordinate.js';
import { AMapRouteParseError } from './errors.js';
import { Maneuver, createRoute, createStep } from './route-model.js';

export class AMapRouteParser {
  parse(response) {
    validateSuccess(response);

    const paths = normalizeCollection(response.route?.paths, 'path');
    if (paths.length === 0) throw parseError('高德响应中没有步行路线', 'EMPTY_PATHS');

    const path = paths[0];
    const rawSteps = normalizeCollection(path?.steps, 'step');
    if (rawSteps.length === 0) throw parseError('高德步行路线没有分段', 'EMPTY_STEPS');

    const steps = rawSteps.map((step, index) => parseStep(step, index));
    const mergedPolyline = mergeStepPolylines(steps);
    const totalDistanceM = numberOrFallback(path?.distance, sum(steps, 'distanceM'));
    const totalDurationS = numberOrFallback(firstRecord(path?.cost)?.duration ?? path?.duration, sum(steps, 'durationS'));

    return createRoute({
      totalDistanceM,
      totalDurationS,
      polyline: mergedPolyline.length > 0 ? mergedPolyline : parsePolyline(path?.polyline),
      steps
    });
  }
}

export function mapAmapManeuver({ action = '', assistantAction = '' } = {}) {
  const text = `${action} ${assistantAction}`.trim().toLowerCase();

  if (/到达|目的地|终点|arrive/.test(text)) return Maneuver.ARRIVE;
  if (/掉头|调头|折返|回转|u[- ]?turn/.test(text)) return Maneuver.UTURN;
  if (/人行横道|斑马线|过马路|crosswalk/.test(text)) return Maneuver.CROSSWALK;
  if (/楼梯|阶梯|台阶|stairs?/.test(text)) return Maneuver.STAIRS;
  if (/左前方|左斜|稍向左|slight[- ]?left/.test(text)) return Maneuver.SLIGHT_LEFT;
  if (/右前方|右斜|稍向右|slight[- ]?right/.test(text)) return Maneuver.SLIGHT_RIGHT;
  if (/左转|向左|turn left/.test(text)) return Maneuver.LEFT;
  if (/右转|向右|turn right/.test(text)) return Maneuver.RIGHT;
  if (/直行|向前|继续前行|straight/.test(text)) return Maneuver.STRAIGHT;
  return Maneuver.UNKNOWN;
}

function parseStep(rawStep, index) {
  const step = firstRecord(rawStep);
  const navi = firstRecord(step.navi);
  const cost = firstRecord(step.cost);
  const polyline = parsePolyline(step.polyline);
  const instruction = textOrEmpty(step.instruction);
  const action = textOrEmpty(navi.action ?? step.action);
  const assistantAction = textOrEmpty(navi.assistant_action ?? step.assistant_action);
  const walkType = textOrEmpty(navi.walk_type ?? step.walk_type);

  return createStep({
    index,
    instruction,
    orientation: textOrEmpty(step.orientation),
    roadName: textOrEmpty(step.road_name ?? step.road),
    distanceM: numberOrFallback(step.step_distance ?? step.distance, 0),
    durationS: numberOrFallback(cost.duration ?? step.duration, 0),
    action,
    assistantAction,
    walkType,
    maneuver: mapAmapManeuver({ action, assistantAction, walkType }),
    polyline,
    start: polyline[0] ?? null,
    end: polyline.at(-1) ?? null
  });
}

function parsePolyline(value) {
  const values = Array.isArray(value) ? value : [value];
  const rawPoints = values
    .flatMap(item => item === undefined || item === null ? [] : String(item).split(';'))
    .map(point => point.trim())
    .filter(Boolean);
  const points = [];
  let previousKey = null;

  for (const rawPoint of rawPoints) {
    const parts = rawPoint.split(',').map(part => part.trim());
    if (parts.length !== 2 || parts.some(part => part === '')) continue;
    const [lngText, latText] = parts;
    const lng = Number(lngText);
    const lat = Number(latText);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    try {
      const point = createGcj02Coordinate(lng, lat);
      const key = coordinateCacheKey(point);
      if (key === previousKey) continue;
      previousKey = key;
      points.push(point);
    } catch {
      // A damaged or out-of-range point is ignored; valid points remain usable.
    }
  }

  return points;
}

function mergeStepPolylines(steps) {
  const result = [];
  const seen = new Set();
  for (const step of steps) {
    for (const point of step.polyline) {
      const key = coordinateCacheKey(point);
      if (seen.has(key)) continue;
      seen.add(key);
      result.push(point);
    }
  }
  return result;
}

function validateSuccess(response) {
  const status = String(response?.status ?? '');
  const infocode = String(response?.infocode ?? '');
  if (status !== '1' || (infocode && infocode !== '10000')) {
    throw parseError('不能解析失败的高德步行路线响应', 'AMAP_ERROR');
  }
}

function normalizeCollection(value, nestedKey) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  if (nestedKey in value) return normalizeCollection(value[nestedKey], nestedKey);
  return [value];
}

function firstRecord(value) {
  if (Array.isArray(value)) return firstRecord(value[0]);
  return value && typeof value === 'object' ? value : {};
}

function numberOrFallback(value, fallback) {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function textOrEmpty(value) {
  return value === undefined || value === null ? '' : String(value);
}

function sum(items, field) {
  return items.reduce((total, item) => total + item[field], 0);
}

function parseError(message, code) {
  return new AMapRouteParseError(message, { code });
}
