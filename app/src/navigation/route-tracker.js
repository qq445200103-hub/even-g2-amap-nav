import { CoordinateDatum, createCoordinate } from '../geo/coordinate.js';
import { NAVIGATION_DEFAULTS, NavigationState } from './constants.js';
import {
  buildRouteGeometry,
  distanceBetweenCoordinates,
  findClosestStepProjection,
  projectPositionOnStep,
} from './geometry.js';

function assertRoute(route) {
  if (!route || !Array.isArray(route.steps) || route.steps.length === 0) {
    throw new TypeError('RouteTracker 需要至少包含一个 step 的 Route');
  }
}

export function createPosition({ lng, lat, datum, timestamp, accuracyM }) {
  if (datum !== CoordinateDatum.GCJ02) {
    throw new TypeError('Position 必须明确标记为 GCJ-02，禁止直接使用 WGS84');
  }
  const coordinate = createCoordinate({ lng, lat, datum });
  const parsedTimestamp = Number(timestamp);
  const parsedAccuracy = Number(accuracyM);
  if (!Number.isFinite(parsedTimestamp)) {
    throw new TypeError('Position.timestamp 必须是有效时间戳');
  }
  if (!Number.isFinite(parsedAccuracy) || parsedAccuracy < 0) {
    throw new TypeError('Position.accuracyM 必须是非负数');
  }
  return Object.freeze({
    ...coordinate,
    timestamp: parsedTimestamp,
    accuracyM: parsedAccuracy,
  });
}

function mergeOptions(options) {
  return Object.freeze({ ...NAVIGATION_DEFAULTS, ...options });
}

function safeErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error ?? '未知错误');
  return message.replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
}

export class RouteTracker {
  constructor(route, options = {}) {
    assertRoute(route);
    this.options = mergeOptions(options);
    this.routeVersion = 1;
    this.#installRoute(route);
    this.state = NavigationState.NAVIGATING;
    this.lastSnapshot = this.#makeSnapshot();
  }

  #installRoute(route) {
    assertRoute(route);
    this.route = route;
    this.geometry = buildRouteGeometry(route);
    this.stepIndex = 0;
    this.routeProgressM = 0;
    this.maxRouteProgressM = 0;
    this.stepAdvanceCandidate = null;
    this.stepAdvanceConfirmations = 0;
    this.offRouteStartedAt = null;
    this.offRouteTriggered = false;
    this.offRouteExcursionId = 0;
    this.arrivalStartedAt = null;
    this.lastPosition = null;
    this.lastProjection = null;
    this.lastError = null;
    this.lastDiagnostics = Object.freeze({
      positionAccepted: false,
      reason: '等待第一个定位点',
      routeVersion: this.routeVersion,
    });
  }

  update(positionInput) {
    if (this.state === NavigationState.ARRIVED || this.state === NavigationState.STOPPED) {
      return this.lastSnapshot;
    }

    const position = createPosition(positionInput);
    if (this.lastPosition && position.timestamp < this.lastPosition.timestamp) {
      this.lastDiagnostics = Object.freeze({
        ...this.lastDiagnostics,
        positionAccepted: false,
        reason: '忽略早于上一定位点的时间戳',
        ignoredTimestamp: position.timestamp,
      });
      this.lastSnapshot = this.#makeSnapshot();
      return this.lastSnapshot;
    }

    this.lastPosition = position;
    const candidateStepIndexes = this.#candidateStepIndexes();
    const best = findClosestStepProjection(position, this.geometry, candidateStepIndexes);
    if (!best) {
      this.lastDiagnostics = Object.freeze({
        positionAccepted: false,
        reason: '当前 Route 没有可匹配的折线点',
        routeVersion: this.routeVersion,
      });
      this.lastSnapshot = this.#makeSnapshot();
      return this.lastSnapshot;
    }

    const stepDiagnostics = this.#updateStep(position);
    const progressProjection = projectPositionOnStep(position, this.geometry.steps[this.stepIndex]);
    this.lastProjection = best;
    const minimumAllowedProgressM = Math.max(
      0,
      this.maxRouteProgressM - this.options.progressRollbackToleranceM,
    );
    this.routeProgressM = Math.max(minimumAllowedProgressM, progressProjection.routeAlongM);
    this.maxRouteProgressM = Math.max(this.maxRouteProgressM, progressProjection.routeAlongM);

    const accuracyQualified = position.accuracyM <= this.options.maxOffRouteAccuracyM;
    const offRoute = this.#updateOffRoute(best.distanceM, position.timestamp, accuracyQualified);
    const arrival = this.#updateArrival(position, position.timestamp, accuracyQualified);

    if (arrival.arrived) {
      this.state = NavigationState.ARRIVED;
    } else if (this.state !== NavigationState.REROUTING) {
      this.state = NavigationState.NAVIGATING;
    }

    this.lastDiagnostics = Object.freeze({
      positionAccepted: true,
      routeVersion: this.routeVersion,
      accuracyQualified,
      accuracyM: position.accuracyM,
      candidateStepIndexes,
      matchedStepIndex: best.stepIndex,
      rawRouteProgressM: progressProjection.routeAlongM,
      acceptedRouteProgressM: this.routeProgressM,
      maxRouteProgressM: this.maxRouteProgressM,
      ...stepDiagnostics,
      ...offRoute.diagnostics,
      ...arrival.diagnostics,
      lastError: this.lastError,
    });

    this.lastSnapshot = this.#makeSnapshot({
      offRouteDistanceM: best.distanceM,
      rerouteNeeded: offRoute.rerouteNeeded && !arrival.arrived,
      arrived: arrival.arrived,
    });
    return this.lastSnapshot;
  }

  #candidateStepIndexes() {
    return [...new Set([
      Math.max(0, this.stepIndex - 1),
      this.stepIndex,
      Math.min(this.route.steps.length - 1, this.stepIndex + 1),
    ])];
  }

  #updateStep(position) {
    const currentGeometry = this.geometry.steps[this.stepIndex];
    const nextGeometry = this.geometry.steps[this.stepIndex + 1];
    if (!nextGeometry) {
      this.stepAdvanceCandidate = null;
      this.stepAdvanceConfirmations = 0;
      return {
        stepAdvanceCandidate: null,
        stepAdvanceConfirmations: 0,
        stepAdvanceReason: '已经是最后一个 step',
      };
    }

    const currentProjection = projectPositionOnStep(position, currentGeometry);
    const nextProjection = projectPositionOnStep(position, nextGeometry);
    const atOrPastManeuver = currentProjection.stepRemainingM <= this.options.stepManeuverProximityM;
    const nextMatches = nextProjection.distanceM
      <= currentProjection.distanceM + this.options.nextStepMatchToleranceM;
    const shouldAdvance = atOrPastManeuver && nextMatches;

    if (shouldAdvance) {
      if (this.stepAdvanceCandidate === this.stepIndex + 1) {
        this.stepAdvanceConfirmations += 1;
      } else {
        this.stepAdvanceCandidate = this.stepIndex + 1;
        this.stepAdvanceConfirmations = 1;
      }
    } else {
      this.stepAdvanceCandidate = null;
      this.stepAdvanceConfirmations = 0;
    }

    const diagnostics = {
      currentStepRemainingGeometryM: currentProjection.stepRemainingM,
      currentStepMatchDistanceM: currentProjection.distanceM,
      nextStepMatchDistanceM: nextProjection.distanceM,
      atOrPastManeuver,
      nextStepMatches: nextMatches,
      stepAdvanceCandidate: this.stepAdvanceCandidate,
      stepAdvanceConfirmations: this.stepAdvanceConfirmations,
    };

    if (this.stepAdvanceConfirmations >= this.options.stepAdvanceConfirmationCount) {
      this.stepIndex += 1;
      this.stepAdvanceCandidate = null;
      this.stepAdvanceConfirmations = 0;
      diagnostics.stepAdvanced = true;
      diagnostics.advancedToStepIndex = this.stepIndex;
    } else {
      diagnostics.stepAdvanced = false;
    }
    return diagnostics;
  }

  #updateOffRoute(distanceM, timestamp, accuracyQualified) {
    let rerouteNeeded = false;
    let pausedForPoorAccuracy = false;

    if (distanceM <= this.options.offRouteThresholdM && accuracyQualified) {
      this.offRouteStartedAt = null;
      this.offRouteTriggered = false;
    } else if (!accuracyQualified) {
      pausedForPoorAccuracy = true;
      this.offRouteStartedAt = null;
    } else if (this.offRouteStartedAt === null) {
      this.offRouteStartedAt = timestamp;
      this.offRouteExcursionId += 1;
    } else if (
      !this.offRouteTriggered
      && timestamp - this.offRouteStartedAt >= this.options.offRouteDurationMs
    ) {
      this.offRouteTriggered = true;
    }
    rerouteNeeded = this.offRouteTriggered;

    return {
      rerouteNeeded,
      diagnostics: {
        offRouteThresholdM: this.options.offRouteThresholdM,
        offRouteStartedAt: this.offRouteStartedAt,
        offRouteDurationMs: this.offRouteStartedAt === null ? 0 : timestamp - this.offRouteStartedAt,
        offRouteTriggeredForExcursion: this.offRouteTriggered,
        offRouteExcursionId: this.offRouteExcursionId,
        offRouteTimerPausedForPoorAccuracy: pausedForPoorAccuracy,
      },
    };
  }

  #updateArrival(position, timestamp, accuracyQualified) {
    const destination = this.geometry.destination;
    const isFinalStep = this.stepIndex === this.route.steps.length - 1;
    const destinationDistanceM = destination
      ? distanceBetweenCoordinates(position, destination)
      : Number.POSITIVE_INFINITY;
    const geometryRemainingM = Math.max(0, this.geometry.totalLengthM - this.routeProgressM);
    const arrivalCandidate = accuracyQualified
      && isFinalStep
      && destinationDistanceM <= this.options.arrivalRadiusM
      && geometryRemainingM <= this.options.arrivalRouteEndProximityM;

    if (!arrivalCandidate) {
      this.arrivalStartedAt = null;
    } else if (this.arrivalStartedAt === null) {
      this.arrivalStartedAt = timestamp;
    }

    const arrivalDurationMs = this.arrivalStartedAt === null ? 0 : timestamp - this.arrivalStartedAt;
    return {
      arrived: arrivalCandidate && arrivalDurationMs >= this.options.arrivalDurationMs,
      diagnostics: {
        isFinalStep,
        destinationDistanceM,
        routeEndGeometryRemainingM: geometryRemainingM,
        arrivalCandidate,
        arrivalStartedAt: this.arrivalStartedAt,
        arrivalDurationMs,
      },
    };
  }

  beginReroute() {
    if (this.state === NavigationState.ARRIVED || this.state === NavigationState.STOPPED) {
      return this.lastSnapshot;
    }
    this.state = NavigationState.REROUTING;
    this.lastError = null;
    this.lastSnapshot = this.#makeSnapshot();
    return this.lastSnapshot;
  }

  replaceRoute(route) {
    if (this.state === NavigationState.ARRIVED || this.state === NavigationState.STOPPED) {
      return this.lastSnapshot;
    }
    this.routeVersion += 1;
    this.#installRoute(route);
    this.state = NavigationState.NAVIGATING;
    this.lastSnapshot = this.#makeSnapshot();
    return this.lastSnapshot;
  }

  failReroute(error) {
    if (this.state === NavigationState.ARRIVED || this.state === NavigationState.STOPPED) {
      return this.lastSnapshot;
    }
    this.lastError = safeErrorMessage(error);
    this.state = NavigationState.ERROR;
    this.lastDiagnostics = Object.freeze({
      ...this.lastDiagnostics,
      lastError: this.lastError,
    });
    this.lastSnapshot = this.#makeSnapshot();
    return this.lastSnapshot;
  }

  stop() {
    if (this.state !== NavigationState.ARRIVED) {
      this.state = NavigationState.STOPPED;
    }
    this.lastSnapshot = this.#makeSnapshot();
    return this.lastSnapshot;
  }

  getSnapshot() {
    return this.lastSnapshot;
  }

  #makeSnapshot(overrides = {}) {
    const currentStep = this.route.steps[this.stepIndex] ?? null;
    const nextStep = this.route.steps[this.stepIndex + 1] ?? null;
    const currentGeometry = this.geometry.steps[this.stepIndex];
    const currentProjection = this.lastPosition && currentGeometry
      ? projectPositionOnStep(this.lastPosition, currentGeometry)
      : null;
    const currentFraction = currentGeometry?.lengthM > 0 && currentProjection
      ? Math.max(0, Math.min(1, currentProjection.alongM / currentGeometry.lengthM))
      : 0;
    const distanceToManeuverM = currentStep
      ? Math.max(0, Number(currentStep.distanceM || currentGeometry?.lengthM || 0) * (1 - currentFraction))
      : 0;
    const routeDistanceM = Number(this.route.totalDistanceM || this.geometry.totalLengthM || 0);
    const progressRatio = this.geometry.totalLengthM > 0
      ? Math.max(0, Math.min(1, this.routeProgressM / this.geometry.totalLengthM))
      : 0;

    return Object.freeze({
      state: this.state,
      stepIndex: this.stepIndex,
      currentStep,
      nextStep,
      distanceToManeuverM,
      distanceRemainingM: Math.max(0, routeDistanceM * (1 - progressRatio)),
      routeDistanceM,
      offRouteDistanceM: overrides.offRouteDistanceM ?? this.lastProjection?.distanceM ?? null,
      rerouteNeeded: overrides.rerouteNeeded ?? false,
      arrived: overrides.arrived ?? this.state === NavigationState.ARRIVED,
      diagnostics: this.lastDiagnostics,
    });
  }
}
