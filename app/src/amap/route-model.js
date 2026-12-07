export const Maneuver = Object.freeze({
  STRAIGHT: 'straight',
  LEFT: 'left',
  RIGHT: 'right',
  SLIGHT_LEFT: 'slight-left',
  SLIGHT_RIGHT: 'slight-right',
  UTURN: 'uturn',
  CROSSWALK: 'crosswalk',
  STAIRS: 'stairs',
  ARRIVE: 'arrive',
  UNKNOWN: 'unknown'
});

/**
 * @typedef {'straight'|'left'|'right'|'slight-left'|'slight-right'|'uturn'|'crosswalk'|'stairs'|'arrive'|'unknown'} ManeuverValue
 */

/**
 * Existing normalized step contract shared by RouteTracker, text HUD and the
 * renderer-independent route geometry adapter.
 *
 * @typedef {object} RouteStep
 * @property {number} index
 * @property {string} instruction
 * @property {string} orientation
 * @property {string} roadName
 * @property {number} distanceM
 * @property {number} durationS
 * @property {string} action
 * @property {string} assistantAction
 * @property {string} walkType
 * @property {ManeuverValue} maneuver
 * @property {readonly object[]} polyline
 * @property {object|null} start
 * @property {object|null} end
 */

export function createRoute({ totalDistanceM, totalDurationS, polyline, steps }) {
  return Object.freeze({
    totalDistanceM,
    totalDurationS,
    polyline: Object.freeze([...polyline]),
    steps: Object.freeze([...steps])
  });
}

export function createStep({
  index,
  instruction,
  orientation,
  roadName,
  distanceM,
  durationS,
  action,
  assistantAction,
  walkType,
  maneuver,
  polyline,
  start,
  end
}) {
  return Object.freeze({
    index,
    instruction,
    orientation,
    roadName,
    distanceM,
    durationS,
    action,
    assistantAction,
    walkType,
    maneuver,
    polyline: Object.freeze([...polyline]),
    start,
    end
  });
}
