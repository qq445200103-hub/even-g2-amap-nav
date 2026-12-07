import { Maneuver, createRoute, createStep } from '../amap/route-model.js';
import { NavigationState } from '../navigation/constants.js';
import { HudViewModel } from './view-model.js';

function mockStep(index, maneuver, instruction, roadName) {
  return createStep({
    index,
    instruction,
    orientation: '',
    roadName,
    distanceM: 200,
    durationS: 180,
    action: '',
    assistantAction: '',
    walkType: '',
    maneuver,
    polyline: [],
    start: null,
    end: null,
  });
}

const current = mockStep(0, Maneuver.RIGHT, '向右转进入人民路', '人民路');
const next = mockStep(1, Maneuver.LEFT, '左转进入建设路', '建设路');
const route = createRoute({ totalDistanceM: 1_800, totalDurationS: 1_440, polyline: [], steps: [current, next] });

function snapshot(overrides = {}) {
  return {
    state: NavigationState.NAVIGATING,
    stepIndex: 0,
    currentStep: current,
    nextStep: next,
    distanceToManeuverM: 120,
    distanceRemainingM: 1_800,
    routeDistanceM: 1_800,
    offRouteDistanceM: 2,
    rerouteNeeded: false,
    arrived: false,
    diagnostics: {},
    ...overrides,
  };
}

export const MOCK_HUD_SCENARIOS = Object.freeze({
  straight: Object.freeze({ label: '直行', model: HudViewModel.fromSnapshot(snapshot({
    currentStep: mockStep(0, Maneuver.STRAIGHT, '沿中山路向前直行', '中山路'),
    distanceToManeuverM: 9,
  }), { route, destinationName: '市民中心' }) }),
  'right-turn': Object.freeze({ label: '右转', model: HudViewModel.fromSnapshot(snapshot(), { route, destinationName: '市民中心' }) }),
  'left-turn': Object.freeze({ label: '左转', model: HudViewModel.fromSnapshot(snapshot({
    currentStep: next,
    nextStep: null,
    distanceToManeuverM: 999,
  }), { route, destinationName: '市民中心' }) }),
  rerouting: Object.freeze({ label: '重算', model: HudViewModel.fromSnapshot(snapshot({ state: NavigationState.REROUTING }), { route }) }),
  arrived: Object.freeze({ label: '到达', model: HudViewModel.fromSnapshot(snapshot({ state: NavigationState.ARRIVED, arrived: true }), { route, destinationName: '深圳市民中心' }) }),
  error: Object.freeze({ label: '错误', model: HudViewModel.error('网络连接失败，请检查手机网络') }),
});
