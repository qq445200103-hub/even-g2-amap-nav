import { Maneuver } from '../amap/route-model.js';

export const MANEUVER_PRESENTATION = Object.freeze({
  [Maneuver.STRAIGHT]: Object.freeze({ arrow: '↑', action: '直行' }),
  [Maneuver.LEFT]: Object.freeze({ arrow: '←', action: '左转' }),
  [Maneuver.RIGHT]: Object.freeze({ arrow: '→', action: '右转' }),
  [Maneuver.SLIGHT_LEFT]: Object.freeze({ arrow: '↖', action: '向左前方' }),
  [Maneuver.SLIGHT_RIGHT]: Object.freeze({ arrow: '↗', action: '向右前方' }),
  [Maneuver.UTURN]: Object.freeze({ arrow: '↩', action: '掉头' }),
  [Maneuver.CROSSWALK]: Object.freeze({ arrow: '↑', action: '通过人行横道' }),
  [Maneuver.STAIRS]: Object.freeze({ arrow: '↑', action: '走楼梯' }),
  [Maneuver.ARRIVE]: Object.freeze({ arrow: '✓', action: '到达目的地' }),
  [Maneuver.UNKNOWN]: Object.freeze({ arrow: '↑', action: '继续步行' }),
});

export function maneuverPresentation(maneuver) {
  return MANEUVER_PRESENTATION[maneuver] ?? MANEUVER_PRESENTATION[Maneuver.UNKNOWN];
}

export function formatHudDistance(distanceM) {
  const meters = Math.max(0, Number(distanceM) || 0);
  if (meters < 1_000) return `${Math.round(meters)}m`;
  const kilometers = meters / 1_000;
  return `${kilometers < 10 ? kilometers.toFixed(1) : Math.round(kilometers)}km`;
}

export function formatHudDuration(durationS) {
  const seconds = Math.max(0, Number(durationS) || 0);
  return `约${Math.max(1, Math.ceil(seconds / 60))}分钟`;
}

export function truncateHudText(value, maxLength, fallback = '') {
  const normalized = String(value ?? '').replace(/\s+/g, ' ').trim();
  const characters = Array.from(normalized || fallback);
  if (characters.length <= maxLength) return characters.join('');
  return `${characters.slice(0, Math.max(1, maxLength - 1)).join('')}…`;
}

export function formatCurrentStep(step) {
  if (!step) return '继续沿路线步行';
  const { action } = maneuverPresentation(step.maneuver);
  const roadName = truncateHudText(step.roadName, 9);

  if (step.maneuver === Maneuver.ARRIVE) return '到达目的地';
  if (step.maneuver === Maneuver.UNKNOWN || !MANEUVER_PRESENTATION[step.maneuver]) {
    return truncateHudText(step.instruction, 16, roadName ? `沿${roadName}继续步行` : action);
  }
  if (step.maneuver === Maneuver.CROSSWALK || step.maneuver === Maneuver.STAIRS) {
    return truncateHudText(roadName ? `${action} · ${roadName}` : action, 16);
  }
  if (roadName) {
    if (step.maneuver === Maneuver.STRAIGHT) return truncateHudText(`沿${roadName}直行`, 16);
    return truncateHudText(`${action}进入${roadName}`, 16);
  }
  return truncateHudText(step.instruction, 16, action);
}

export function formatNextStep(step) {
  if (!step) return '';
  const presentation = maneuverPresentation(step.maneuver);
  const target = truncateHudText(step.roadName, 8)
    || truncateHudText(step.instruction, 9)
    || presentation.action;
  return truncateHudText(`下一步 ${presentation.arrow} ${target}`, 17);
}

export function formatRemaining(distanceM, durationS) {
  return `剩余 ${formatHudDistance(distanceM)} · ${formatHudDuration(durationS)}`;
}
