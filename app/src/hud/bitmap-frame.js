import { Maneuver } from '../amap/route-model.js';
import {
  formatCurrentStep,
  formatHudDistance,
  maneuverPresentation,
  truncateHudText,
} from './formatter.js';

/**
 * Normalize HudRouteModel + one pure geometry frame into the only data shape
 * accepted by the bitmap renderer. No Canvas or Even bridge calls occur here.
 *
 * @param {object} model
 * @param {object} geometry
 */
export function createHudBitmapFrame(model, geometry) {
  if (!model?.geometry?.steps || !Array.isArray(geometry?.routePath)) {
    throw new TypeError('HUD 位图帧需要 HudRouteModel 和归一化路线几何');
  }
  const steps = model.geometry.steps;
  const currentStepPosition = steps.findIndex(step => step.stepIndex === geometry.progress?.stepIndex);
  const currentStep = currentStepPosition >= 0 ? steps[currentStepPosition] : steps[0] ?? null;
  const nextStep = geometry.nextTurnMarker
    ? steps.find(step => step.stepIndex === geometry.nextTurnMarker.stepIndex) ?? null
    : steps[currentStepPosition + 1] ?? null;
  const maneuver = normalizeManeuver(
    geometry.nextTurnMarker?.maneuver ?? currentStep?.maneuver,
  );
  const distanceM = geometry.nextTurnMarker
    ? Math.max(0, geometry.nextTurnMarker.routeAlongM - geometry.progress.alongM)
    : Math.max(0, geometry.progress.totalLengthM - geometry.progress.alongM);
  const currentInstruction = formatCurrentStep(currentStep);
  const nextInstruction = nextStep
    ? `下一步 ${formatCurrentStep(nextStep)}`
    : '';
  const routePath = geometry.routePath.map(point => Object.freeze({
    xM: finite(point.xM),
    yM: finite(point.yM),
    routeAlongM: finite(point.routeAlongM),
    moveTo: Boolean(point.moveTo),
    stepIndex: Number(point.stepIndex) || 0,
    preserveReason: point.preserveReason ?? null,
  }));
  const currentMarker = Object.freeze({
    xM: finite(geometry.currentMarker?.xM),
    yM: finite(geometry.currentMarker?.yM),
  });
  const nextTurnMarker = geometry.nextTurnMarker?.visible !== false
    && Number.isFinite(Number(geometry.nextTurnMarker?.xM))
    && Number.isFinite(Number(geometry.nextTurnMarker?.yM))
    ? Object.freeze({
      xM: Number(geometry.nextTurnMarker.xM),
      yM: Number(geometry.nextTurnMarker.yM),
      maneuver,
      routeAlongM: finite(geometry.nextTurnMarker.routeAlongM),
    })
    : null;

  const normalized = {
    schemaVersion: 1,
    routePath: Object.freeze(routePath),
    currentMarker,
    nextTurnMarker,
    routeProgressM: finite(geometry.progress?.alongM),
    bearing: finite(geometry.bearing),
    arrowKey: maneuverPresentation(maneuver) ? maneuver : Maneuver.UNKNOWN,
    distanceText: formatHudDistance(distanceM),
    currentInstruction: truncateHudText(currentInstruction, 20, '继续沿路线步行'),
    nextInstruction: truncateHudText(nextInstruction, 19, ''),
  };
  return Object.freeze({
    ...normalized,
    signature: createBitmapFrameSignature(normalized),
  });
}

function createBitmapFrameSignature(frame) {
  return JSON.stringify({
    routePath: frame.routePath.map(point => [
      quantize(point.xM, 2),
      quantize(point.yM, 2),
      quantize(point.routeAlongM, 2),
      point.moveTo ? 1 : 0,
    ]),
    current: [quantize(frame.currentMarker.xM, 2), quantize(frame.currentMarker.yM, 2)],
    turn: frame.nextTurnMarker
      ? [quantize(frame.nextTurnMarker.xM, 2), quantize(frame.nextTurnMarker.yM, 2), frame.nextTurnMarker.maneuver]
      : null,
    progress: quantize(frame.routeProgressM, 1),
    arrowKey: frame.arrowKey,
    distanceText: frame.distanceText,
    currentInstruction: frame.currentInstruction,
    nextInstruction: frame.nextInstruction,
  });
}

function normalizeManeuver(value) {
  return Object.values(Maneuver).includes(value) ? value : Maneuver.UNKNOWN;
}

function quantize(value, quantum) {
  return Math.round(finite(value) / quantum) * quantum;
}

function finite(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}
