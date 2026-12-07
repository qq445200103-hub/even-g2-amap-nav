import { NAVIGATION_DEFAULTS, NavigationState } from './constants.js';

function safeMessage(error) {
  const message = error instanceof Error ? error.message : String(error ?? '未知错误');
  return message.replace(/([?&]key=)[^&\s]+/gi, '$1[REDACTED]');
}

export class RerouteController {
  constructor({
    tracker,
    requestRoute,
    clock = () => Date.now(),
    cooldownMs = NAVIGATION_DEFAULTS.rerouteCooldownMs,
  }) {
    if (!tracker || typeof tracker.replaceRoute !== 'function') {
      throw new TypeError('RerouteController 需要 RouteTracker');
    }
    if (typeof requestRoute !== 'function') {
      throw new TypeError('RerouteController 需要 requestRoute 函数');
    }
    this.tracker = tracker;
    this.requestRoute = requestRoute;
    this.clock = clock;
    this.cooldownMs = cooldownMs;
    this.cooldownUntil = 0;
    this.inFlight = null;
    this.abortController = null;
    this.handledExcursionId = null;
  }

  handleSnapshot(snapshot, context = {}) {
    if (snapshot.arrived || snapshot.state === NavigationState.STOPPED) {
      this.cancel();
      return Promise.resolve({ status: 'stopped', snapshot });
    }
    if (this.inFlight) {
      return this.inFlight;
    }
    if (!snapshot.rerouteNeeded) {
      return Promise.resolve({ status: 'not-needed', snapshot });
    }
    const excursionId = snapshot.diagnostics?.offRouteExcursionId ?? 'unknown-excursion';
    if (this.handledExcursionId === excursionId) {
      return Promise.resolve({ status: 'already-handled', snapshot: this.tracker.getSnapshot() });
    }
    if (this.clock() < this.cooldownUntil) {
      return Promise.resolve({
        status: 'cooldown',
        retryAfterMs: this.cooldownUntil - this.clock(),
        snapshot: this.tracker.getSnapshot(),
      });
    }

    this.abortController = new AbortController();
    this.handledExcursionId = excursionId;
    this.tracker.beginReroute();
    const operation = (async () => {
      try {
        const route = await this.requestRoute({
          ...context,
          signal: this.abortController.signal,
        });
        if (!route || !Array.isArray(route.steps) || route.steps.length === 0) {
          throw new Error('重新规划返回了空路线');
        }
        const nextSnapshot = this.tracker.replaceRoute(route);
        this.cooldownUntil = 0;
        this.handledExcursionId = null;
        return { status: 'succeeded', snapshot: nextSnapshot };
      } catch (error) {
        if (this.abortController?.signal.aborted) {
          return { status: 'cancelled', snapshot: this.tracker.getSnapshot() };
        }
        this.cooldownUntil = this.clock() + this.cooldownMs;
        const nextSnapshot = this.tracker.failReroute(`重新规划失败：${safeMessage(error)}`);
        return {
          status: 'failed',
          error: nextSnapshot.diagnostics.lastError,
          retryAfterMs: this.cooldownMs,
          snapshot: nextSnapshot,
        };
      } finally {
        this.inFlight = null;
        this.abortController = null;
      }
    })();
    this.inFlight = operation;
    return operation;
  }

  cancel() {
    this.abortController?.abort();
  }

  getStatus() {
    return Object.freeze({
      inFlight: Boolean(this.inFlight),
      cooldownUntil: this.cooldownUntil,
      cooldownRemainingMs: Math.max(0, this.cooldownUntil - this.clock()),
    });
  }
}
