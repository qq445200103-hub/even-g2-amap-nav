import { NavigationState } from '../navigation/constants.js';
import {
  formatCurrentStep,
  formatHudDistance,
  formatNextStep,
  formatRemaining,
  maneuverPresentation,
  truncateHudText,
} from './formatter.js';

function remainingDuration(snapshot, route) {
  const totalDurationS = Number(route?.totalDurationS) || 0;
  const routeDistanceM = Number(snapshot?.routeDistanceM) || Number(route?.totalDistanceM) || 0;
  if (routeDistanceM <= 0) return totalDurationS;
  return totalDurationS * Math.max(0, Number(snapshot?.distanceRemainingM) || 0) / routeDistanceM;
}

function finalize(model) {
  const normalized = Object.freeze({
    mode: model.mode,
    arrow: model.arrow,
    arrowKey: model.arrowKey,
    distanceText: truncateHudText(model.distanceText, 9, '—'),
    currentText: truncateHudText(model.currentText, 18, '继续步行'),
    nextText: truncateHudText(model.nextText, 19, ''),
  });
  return Object.freeze({
    ...normalized,
    signature: JSON.stringify(normalized),
  });
}

export class HudViewModel {
  static fromSnapshot(snapshot, { route, destinationName = '' } = {}) {
    if (!snapshot) return HudViewModel.error('导航数据不可用');

    if (snapshot.arrived || snapshot.state === NavigationState.ARRIVED) {
      return finalize({
        mode: 'arrived',
        arrow: '✓',
        arrowKey: 'arrive',
        distanceText: '已到达',
        currentText: '✓ 已到达',
        nextText: truncateHudText(destinationName, 18, '目的地'),
      });
    }

    if (snapshot.state === NavigationState.REROUTING) {
      return finalize({
        mode: 'rerouting',
        arrow: '…',
        arrowKey: 'rerouting',
        distanceText: '请稍候',
        currentText: '正在重新规划…',
        nextText: '继续留意周围道路',
      });
    }

    if (snapshot.state === NavigationState.ERROR) {
      return HudViewModel.error(snapshot.diagnostics?.lastError);
    }

    const presentation = maneuverPresentation(snapshot.currentStep?.maneuver);
    const nextText = formatNextStep(snapshot.nextStep) || formatRemaining(
      snapshot.distanceRemainingM,
      remainingDuration(snapshot, route),
    );
    return finalize({
      mode: 'navigating',
      arrow: presentation.arrow,
      arrowKey: snapshot.currentStep?.maneuver ?? 'unknown',
      distanceText: formatHudDistance(snapshot.distanceToManeuverM),
      currentText: formatCurrentStep(snapshot.currentStep),
      nextText,
    });
  }

  static error(message) {
    return finalize({
      mode: 'error',
      arrow: '!',
      arrowKey: 'error',
      distanceText: '请查看手机',
      currentText: '导航暂不可用',
      nextText: truncateHudText(message, 18, '请检查网络或高德服务'),
    });
  }
}
