const MAX_ENTRIES = 500;

export class NavigationDiagnostics {
  constructor({ maxEntries = MAX_ENTRIES } = {}) {
    this.maxEntries = maxEntries;
    this.enabled = false;
    this.entries = [];
    this.origin = null;
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
  }

  clear() {
    this.entries = [];
    this.origin = null;
  }

  record({ position, snapshot, hud, reason = 'position' }) {
    if (!this.enabled || !position || !snapshot || !hud) return null;
    if (!this.origin) this.origin = { lng: position.lng, lat: position.lat };
    const relative = relativeMeters(this.origin, position);
    const entry = Object.freeze({
      time: new Date(position.timestamp).toISOString(),
      relativeEastM: round(relative.eastM),
      relativeNorthM: round(relative.northM),
      accuracyM: round(position.accuracyM),
      stepIndex: snapshot.stepIndex,
      distanceToManeuverM: round(snapshot.distanceToManeuverM),
      distanceToRouteM: round(snapshot.offRouteDistanceM),
      offRouteAccumulatedMs: Number(snapshot.diagnostics?.offRouteDurationMs) || 0,
      rerouteReason: reason,
      hud: Object.freeze({
        distance: hud.distanceText,
        current: hud.currentText,
        next: hud.nextText,
      }),
    });
    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) this.entries.splice(0, this.entries.length - this.maxEntries);
    return entry;
  }

  list() {
    return Object.freeze([...this.entries]);
  }

  exportText() {
    return JSON.stringify({
      notice: '位置属于敏感信息。本文件仅保存相对首个记录点的米制偏移，不含绝对经纬度或高德 Key。',
      exportedAt: new Date().toISOString(),
      coordinateRepresentation: 'relative-meters-only',
      entries: this.entries,
    }, null, 2);
  }
}

function relativeMeters(origin, position) {
  const latRadians = origin.lat * Math.PI / 180;
  return {
    eastM: (position.lng - origin.lng) * 111_320 * Math.cos(latRadians),
    northM: (position.lat - origin.lat) * 111_320,
  };
}

function round(value) {
  return Number.isFinite(Number(value)) ? Math.round(Number(value) * 10) / 10 : null;
}
