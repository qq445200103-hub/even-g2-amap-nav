/**
 * Renderer-independent logical HUD canvas. The installed SDK 0.0.12 declares
 * image-container bounds in 288 × 144 units, while the G2 display target is
 * 576 × 288 pixels. Raster output size is therefore configurable and must be
 * confirmed at bridge-integration time.
 */
export const HUD_BITMAP_DEFAULTS = Object.freeze({
  logicalWidthPx: 576,
  logicalHeightPx: 288,
  outputWidthPx: 576,
  outputHeightPx: 288,
  sdkContainerMaxWidthUnits: 288,
  sdkContainerMaxHeightUnits: 144,
  safeMarginPx: 16,
  mapLeftPx: 16,
  mapTopPx: 16,
  mapWidthPx: 326,
  mapHeightPx: 256,
  infoLeftPx: 366,
  infoTopPx: 18,
  infoWidthPx: 194,
  infoHeightPx: 252,
  dividerXPx: 354,
  routeLineWidthPx: 10,
  visitedRouteLineWidthPx: 7,
  currentMarkerRadiusPx: 11,
  nextTurnMarkerRadiusPx: 12,
  arrowSizePx: 54,
  distanceFontPx: 44,
  currentFontPx: 27,
  nextFontPx: 22,
  minimumFrameIntervalMs: 500,
});

/** @param {Partial<typeof HUD_BITMAP_DEFAULTS>} [overrides] */
export function resolveHudBitmapConfig(overrides = {}) {
  const config = { ...HUD_BITMAP_DEFAULTS, ...overrides };
  for (const [key, rawValue] of Object.entries(config)) {
    const value = Number(rawValue);
    if (!Number.isFinite(value) || value < 0) {
      throw new TypeError(`HUD 位图配置 ${key} 必须是非负有限数字`);
    }
    config[key] = value;
  }
  if (config.logicalWidthPx <= 0 || config.logicalHeightPx <= 0
    || config.outputWidthPx <= 0 || config.outputHeightPx <= 0) {
    throw new TypeError('HUD 位图尺寸必须大于 0');
  }
  if (config.mapLeftPx + config.mapWidthPx > config.logicalWidthPx
    || config.mapTopPx + config.mapHeightPx > config.logicalHeightPx
    || config.infoLeftPx + config.infoWidthPx > config.logicalWidthPx
    || config.infoTopPx + config.infoHeightPx > config.logicalHeightPx) {
    throw new TypeError('HUD 位图布局超出逻辑画布');
  }
  return Object.freeze(config);
}
