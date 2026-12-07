export const NAVIGATION_DEFAULTS = Object.freeze({
  stepManeuverProximityM: 12,
  stepAdvanceConfirmationCount: 2,
  nextStepMatchToleranceM: 2,
  progressRollbackToleranceM: 8,
  offRouteThresholdM: 30,
  offRouteDurationMs: 5_000,
  maxOffRouteAccuracyM: 45,
  arrivalRadiusM: 20,
  arrivalRouteEndProximityM: 25,
  arrivalDurationMs: 5_000,
  rerouteCooldownMs: 10_000,
  navigationUpdateIntervalMs: 2_000,
});

export const NavigationState = Object.freeze({
  IDLE: 'idle',
  NAVIGATING: 'navigating',
  REROUTING: 'rerouting',
  ARRIVED: 'arrived',
  ERROR: 'error',
  STOPPED: 'stopped',
});
