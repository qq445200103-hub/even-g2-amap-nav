/**
 * @typedef {object} HudRouteGeometryConfig
 * @property {number} lookBehindM
 * @property {number} minimumLookAheadM
 * @property {number} maximumLookAheadM
 * @property {number} afterTurnContextM
 * @property {number} offRouteThresholdM
 * @property {number} progressRollbackToleranceM
 * @property {number} projectionDistanceSlackM
 * @property {number} projectionContinuityWindowM
 * @property {number} stepSwitchAdvanceM
 * @property {number} stepSwitchConfirmationCount
 * @property {number} criticalTurnAngleDeg
 * @property {number} simplifyToleranceM
 * @property {number} viewportWidthPx
 * @property {number} viewportHeightPx
 * @property {number} safeMarginPx
 * @property {number} minimumMetricSpanM
 */

/**
 * All tunable values for the renderer-independent HUD route geometry pipeline.
 * Keep device-specific rendering decisions outside this module.
 * @type {Readonly<HudRouteGeometryConfig>}
 */
export const HUD_ROUTE_GEOMETRY_DEFAULTS = Object.freeze({
  lookBehindM: 30,
  minimumLookAheadM: 80,
  maximumLookAheadM: 400,
  afterTurnContextM: 30,
  offRouteThresholdM: 30,
  progressRollbackToleranceM: 8,
  projectionDistanceSlackM: 8,
  projectionContinuityWindowM: 80,
  stepSwitchAdvanceM: 3,
  stepSwitchConfirmationCount: 2,
  criticalTurnAngleDeg: 35,
  simplifyToleranceM: 1.5,
  viewportWidthPx: 288,
  viewportHeightPx: 144,
  safeMarginPx: 12,
  minimumMetricSpanM: 20,
});

/**
 * Merge and validate caller overrides without mutating the shared defaults.
 *
 * @param {Partial<HudRouteGeometryConfig>} [overrides]
 * @returns {Readonly<HudRouteGeometryConfig>}
 */
export function resolveHudRouteGeometryConfig(overrides = {}) {
  /** @type {HudRouteGeometryConfig} */
  const config = { ...HUD_ROUTE_GEOMETRY_DEFAULTS, ...overrides };

  for (const key of [
    'lookBehindM',
    'minimumLookAheadM',
    'maximumLookAheadM',
    'afterTurnContextM',
    'offRouteThresholdM',
    'progressRollbackToleranceM',
    'projectionDistanceSlackM',
    'projectionContinuityWindowM',
    'stepSwitchAdvanceM',
    'criticalTurnAngleDeg',
    'simplifyToleranceM',
    'viewportWidthPx',
    'viewportHeightPx',
    'safeMarginPx',
    'minimumMetricSpanM',
  ]) {
    const value = Number(config[key]);
    if (!Number.isFinite(value) || value < 0) {
      throw new TypeError(`HUD 路线几何配置 ${key} 必须是非负有限数字`);
    }
    config[key] = value;
  }

  const confirmations = Number(config.stepSwitchConfirmationCount);
  if (!Number.isInteger(confirmations) || confirmations < 1) {
    throw new TypeError('stepSwitchConfirmationCount 必须是大于 0 的整数');
  }
  config.stepSwitchConfirmationCount = confirmations;

  if (config.maximumLookAheadM < config.minimumLookAheadM) {
    throw new TypeError('maximumLookAheadM 不能小于 minimumLookAheadM');
  }
  if (config.safeMarginPx * 2 >= config.viewportWidthPx
    || config.safeMarginPx * 2 >= config.viewportHeightPx) {
    throw new TypeError('safeMarginPx 必须为 HUD 留下可绘制区域');
  }

  return Object.freeze(config);
}
