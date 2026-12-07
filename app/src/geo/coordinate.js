export const CoordinateDatum = Object.freeze({
  WGS84: 'WGS84',
  GCJ02: 'GCJ-02'
});

export function createCoordinate({ lng, lat, datum }) {
  const normalizedLng = Number(lng);
  const normalizedLat = Number(lat);

  if (!Number.isFinite(normalizedLng) || normalizedLng < -180 || normalizedLng > 180) {
    throw new TypeError('经度必须是 -180 到 180 之间的有限数字');
  }

  if (!Number.isFinite(normalizedLat) || normalizedLat < -90 || normalizedLat > 90) {
    throw new TypeError('纬度必须是 -90 到 90 之间的有限数字');
  }

  if (!Object.values(CoordinateDatum).includes(datum)) {
    throw new TypeError('坐标必须明确标记为 WGS84 或 GCJ-02');
  }

  return Object.freeze({
    lng: normalizedLng,
    lat: normalizedLat,
    datum
  });
}

export function createWgs84Coordinate(lng, lat) {
  return createCoordinate({ lng, lat, datum: CoordinateDatum.WGS84 });
}

export function createGcj02Coordinate(lng, lat) {
  return createCoordinate({ lng, lat, datum: CoordinateDatum.GCJ02 });
}

export function assertCoordinateDatum(coordinate, expectedDatum) {
  const normalized = createCoordinate(coordinate);

  if (normalized.datum !== expectedDatum) {
    throw new TypeError(`坐标类型错误：需要 ${expectedDatum}，收到 ${normalized.datum}`);
  }

  return normalized;
}

export function roundCoordinateValue(value) {
  return Number(Number(value).toFixed(6));
}

export function formatCoordinateValue(value) {
  return roundCoordinateValue(value).toFixed(6);
}

export function coordinateCacheKey(coordinate) {
  return `${coordinate.datum}:${formatCoordinateValue(coordinate.lng)},${formatCoordinateValue(coordinate.lat)}`;
}
