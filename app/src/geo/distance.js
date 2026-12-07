import { createCoordinate } from './coordinate.js';

const EARTH_RADIUS_M = 6371000;

export function distanceMeters(first, second) {
  const from = createCoordinate(first);
  const to = createCoordinate(second);

  if (from.datum !== to.datum) {
    throw new TypeError('计算距离前必须将两个坐标统一到同一坐标系');
  }

  const fromLatRad = degreesToRadians(from.lat);
  const toLatRad = degreesToRadians(to.lat);
  const deltaLat = degreesToRadians(to.lat - from.lat);
  const deltaLng = degreesToRadians(to.lng - from.lng);
  const haversine = Math.sin(deltaLat / 2) ** 2
    + Math.cos(fromLatRad) * Math.cos(toLatRad) * Math.sin(deltaLng / 2) ** 2;

  return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine));
}

function degreesToRadians(degrees) {
  return degrees * Math.PI / 180;
}
