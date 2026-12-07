import { CoordinateDatum, assertCoordinateDatum, createWgs84Coordinate } from '../geo/coordinate.js';

export function coordinateFromBrowserPosition(position) {
  return createWgs84Coordinate(position?.coords?.longitude, position?.coords?.latitude);
}

export function coordinateFromAmapPoi(poi) {
  const [lng, lat] = String(poi?.location ?? '').split(',');
  return assertCoordinateDatum({ lng, lat, datum: CoordinateDatum.GCJ02 }, CoordinateDatum.GCJ02);
}

export function coordinateFromAmapRoutePoint(point) {
  if (typeof point === 'string') {
    const [lng, lat] = point.split(',');
    return assertCoordinateDatum({ lng, lat, datum: CoordinateDatum.GCJ02 }, CoordinateDatum.GCJ02);
  }

  return assertCoordinateDatum(point, CoordinateDatum.GCJ02);
}

export function normalizeLocationForAmap(input, coordinateConverter) {
  if (input?.datum === CoordinateDatum.GCJ02) {
    return Promise.resolve(coordinateConverter.acceptGcj02(input));
  }

  return coordinateConverter.convertWgs84ToGcj02(input);
}
