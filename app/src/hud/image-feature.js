export const HUD_ROUTE_IMAGE_STORAGE_KEY = 'even-g2-amap-walk-nav:hud-route-image-mode';
export const HUD_ROUTE_IMAGE_TEST_CONFIRMED_STORAGE_KEY = 'even-g2-amap-walk-nav:hud-route-image-test-confirmed-v1';

export const HudRouteImageMode = Object.freeze({
  OFF: 'off',
  TEST: 'test',
  DYNAMIC: 'dynamic',
});

export function normalizeHudRouteImageMode(value) {
  return Object.values(HudRouteImageMode).includes(value)
    ? value
    : HudRouteImageMode.OFF;
}

export function readHudRouteImageMode(storage = globalThis.localStorage) {
  try {
    return normalizeHudRouteImageMode(storage?.getItem?.(HUD_ROUTE_IMAGE_STORAGE_KEY));
  } catch {
    return HudRouteImageMode.OFF;
  }
}

export function writeHudRouteImageMode(mode, storage = globalThis.localStorage) {
  const normalized = normalizeHudRouteImageMode(mode);
  try {
    storage?.setItem?.(HUD_ROUTE_IMAGE_STORAGE_KEY, normalized);
  } catch {
    // Feature flag storage failure must never disable the text HUD.
  }
  return normalized;
}

export function readHudRouteImageTestConfirmed(storage = globalThis.localStorage) {
  try {
    return storage?.getItem?.(HUD_ROUTE_IMAGE_TEST_CONFIRMED_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function writeHudRouteImageTestConfirmed(confirmed, storage = globalThis.localStorage) {
  const normalized = Boolean(confirmed);
  try {
    storage?.setItem?.(HUD_ROUTE_IMAGE_TEST_CONFIRMED_STORAGE_KEY, String(normalized));
  } catch {
    // A failed write leaves the safety gate closed on the next launch.
  }
  return normalized;
}
