import { RebuildPageContainer, waitForEvenAppBridge } from '@evenrealities/even_hub_sdk';
import { CoordinateConverter } from './amap/coordinate-converter.js';
import { formatSafeErrorForLog } from './amap/errors.js';
import { KeyProvider } from './amap/key-provider.js';
import { AMapPlaceClient } from './amap/place-client.js';
import { AMapRouteParser } from './amap/route-parser.js';
import { AMapWalkingClient } from './amap/walking-client.js';
import { createWgs84Coordinate } from './geo/coordinate.js';
import { EvenAppLocationProvider } from './location/even-app-location.js';
import { NavigationDiagnostics } from './diagnostics/navigation-diagnostics.js';
import { EvenHubHudRenderer } from './hud/even-hub-renderer.js';
import {
  HudRouteImageMode,
  readHudRouteImageMode,
  readHudRouteImageTestConfirmed,
  writeHudRouteImageMode,
  writeHudRouteImageTestConfirmed,
} from './hud/image-feature.js';
import { createHudBitmapFrame } from './hud/bitmap-frame.js';
import {
  HudBitmapRenderGate,
  renderHudImageTestFrame,
  renderHudRouteLayerBitmap,
} from './hud/bitmap-renderer.js';
import { MOCK_HUD_SCENARIOS } from './hud/mock-scenarios.js';
import { createHudRouteModel } from './hud/route-geometry-model.js';
import { buildHudRouteGeometry } from './hud/route-geometry-pipeline.js';
import { HudViewModel } from './hud/view-model.js';
import { NAVIGATION_DEFAULTS, NavigationState } from './navigation/constants.js';
import { RerouteController } from './navigation/reroute-controller.js';
import { createPosition, RouteTracker } from './navigation/route-tracker.js';
import { createRoutePreviewModel } from './ui/route-preview.js';
import { locationErrorMessage, planningErrorMessage } from './ui/error-messages.js';

const APP_VERSION = __APP_VERSION__;
const keyProvider = new KeyProvider({
  envKey: import.meta.env.DEV ? import.meta.env.VITE_AMAP_KEY : '',
});
const coordinateConverter = new CoordinateConverter({ keyProvider });
const placeClient = new AMapPlaceClient({ keyProvider });
const walkingClient = new AMapWalkingClient({ keyProvider });
const routeParser = new AMapRouteParser();
const diagnostics = new NavigationDiagnostics();
const locationProvider = new EvenAppLocationProvider({
  bridgeProvider: () => state.bridge ?? waitForEvenAppBridge(),
});

const state = {
  bridge: null,
  bridgeConnected: false,
  pageCreated: false,
  hudRenderer: null,
  hudImageAdapter: null,
  hudImageMode: readHudRouteImageMode(),
  hudImageTestConfirmed: readHudRouteImageTestConfirmed(),
  hudImageTestSent: false,
  hudImageRenderGate: new HudBitmapRenderGate(),
  hudImagePreviousProgress: null,
  selectedPlace: null,
  route: null,
  hudRouteModel: null,
  routeTracker: null,
  rerouteController: null,
  lastWgs84: null,
  lastGcj02: null,
  navigationActive: false,
  updateInFlight: false,
  navigationSessionId: 0,
  simulatorTimer: null,
  searchSequence: 0,
  unsubscribers: [],
};

const elements = {};

document.addEventListener('DOMContentLoaded', () => {
  bindElements();
  bindUiEvents();
  renderKeyState();
  renderMockScenarioControls();
  elements.versionText.textContent = `版本 ${APP_VERSION} · Key 永不回显`;

  const params = new URLSearchParams(window.location.search);
  if (params.get('mock') === 'hud') {
    showMockHudPage(params.get('scenario') || 'right-turn');
    return;
  }
  if (params.get('mock') === 'phone') {
    showMockPhonePage();
    return;
  }

  void initializeBridge();
});

function bindElements() {
  for (const id of [
    'settingsButton', 'connectionDot', 'connectionText', 'statusBanner', 'statusText',
    'keyGate', 'firstKeyInput', 'firstKeySave', 'searchSection', 'searchForm', 'searchInput',
    'searchButton', 'results', 'routeCard', 'routeDestination', 'routeDistance', 'routeDuration',
    'routeAddress', 'startButton', 'navigationCard', 'navigationDestination', 'phoneArrow',
    'phoneDistance', 'phoneCurrent', 'phoneNext', 'navigationProgress', 'navigationAccuracy',
    'stopButton', 'settingsDialog', 'keyStatus', 'settingsKeyInput', 'overwriteKeyButton',
    'clearKeyButton', 'scenarioButtons', 'settingsHudStage', 'versionText', 'mockHudPage',
    'mockPageButtons', 'mockHudStage', 'appShell', 'diagnosticsEnabled', 'diagnosticsPanel',
    'diagnosticsStatus', 'diagnosticsLog', 'clearDiagnosticsButton', 'exportDiagnosticsButton',
    'diagnosticsExportDialog', 'confirmDiagnosticsExport',
    'hudRouteImageMode', 'hudRouteImageStatus',
    'confirmHudImageTestButton',
  ]) {
    elements[id] = document.getElementById(id);
  }
}

function bindUiEvents() {
  elements.searchForm.addEventListener('submit', event => {
    event.preventDefault();
    void searchPlaces(elements.searchInput.value);
  });
  elements.firstKeySave.addEventListener('click', () => void saveAndValidateKey(elements.firstKeyInput));
  elements.overwriteKeyButton.addEventListener('click', () => void saveAndValidateKey(elements.settingsKeyInput));
  elements.clearKeyButton.addEventListener('click', clearLocalKey);
  elements.settingsButton.addEventListener('click', () => elements.settingsDialog.showModal());
  elements.startButton.addEventListener('click', () => void startNavigation());
  elements.stopButton.addEventListener('click', () => void stopNavigation());
  elements.diagnosticsEnabled.addEventListener('change', toggleDiagnostics);
  elements.clearDiagnosticsButton.addEventListener('click', clearDiagnostics);
  elements.exportDiagnosticsButton.addEventListener('click', () => elements.diagnosticsExportDialog.showModal());
  elements.confirmDiagnosticsExport.addEventListener('click', exportDiagnostics);
  elements.hudRouteImageMode.value = state.hudImageMode;
  elements.hudRouteImageMode.addEventListener('change', () => void changeHudRouteImageMode(elements.hudRouteImageMode.value));
  elements.confirmHudImageTestButton.addEventListener('click', confirmHudImageTestFrame);
  renderHudRouteImageState();
  window.addEventListener('beforeunload', cleanupApplication);
}

function setStatus(message, tone = 'neutral') {
  elements.statusText.textContent = message;
  elements.statusBanner.dataset.tone = tone;
}

function renderKeyState() {
  const source = keyProvider.getSource();
  const configured = source !== 'missing';
  elements.keyGate.classList.toggle('hidden', configured);
  elements.searchSection.classList.toggle('hidden', !configured);
  elements.searchButton.disabled = !configured;
  elements.keyStatus.textContent = source === 'local'
    ? '本机 Key 已设置，可输入新值覆盖；当前值不会显示。'
    : source === 'environment'
      ? '开发环境 Key 已设置；可用本机 Key 覆盖。'
      : '未配置。没有 Key 时不会发送任何高德请求。';
  if (!configured) setStatus('请先设置高德 Web 服务 Key', 'neutral');
}

async function saveAndValidateKey(input) {
  const candidate = input.value.trim();
  if (!candidate) {
    setStatus('请输入有效的高德 Web 服务 Key', 'error');
    return;
  }
  setStatus('正在校验高德 Key…', 'working');
  try {
    const validationProvider = new KeyProvider({ envKey: candidate, storage: null });
    const validationClient = new AMapPlaceClient({ keyProvider: validationProvider });
    await validationClient.search('北京市民服务中心', { limit: 1 });
    keyProvider.saveLocalKey(candidate);
    input.value = '';
    renderKeyState();
    elements.firstKeyInput.value = '';
    elements.settingsKeyInput.value = '';
    setStatus('高德 Key 校验通过，可以搜索目的地', 'success');
  } catch (error) {
    setStatus(error?.message || '高德 Key 校验失败', 'error');
    console.warn('Key validation failed:', formatSafeErrorForLog(error));
  }
}

function clearLocalKey() {
  keyProvider.clearLocalKey();
  elements.settingsKeyInput.value = '';
  renderKeyState();
  setStatus(
    keyProvider.hasKey() ? '已清除本机覆盖值，继续使用开发环境 Key' : '已清除本机 Key',
    keyProvider.hasKey() ? 'success' : 'neutral',
  );
}

async function searchPlaces(keyword) {
  const query = String(keyword ?? '').trim();
  if (!keyProvider.hasKey()) {
    renderKeyState();
    setStatus('未配置 Key，未发送搜索请求', 'error');
    return;
  }
  if (!query) {
    setStatus('请输入中文目的地', 'error');
    return;
  }

  const sequence = ++state.searchSequence;
  state.selectedPlace = null;
  state.route = null;
  state.hudRouteModel = null;
  elements.routeCard.classList.add('hidden');
  renderResultsMessage('正在搜索', `正在查找“${query}”`);
  setStatus('正在搜索中文目的地…', 'working');
  try {
    const places = await placeClient.search(query);
    if (sequence !== state.searchSequence) return;
    if (places.length === 0) {
      renderResultsMessage('没有找到结果', '请尝试更完整的地名或地址');
      setStatus('没有找到匹配地点', 'neutral');
      return;
    }
    renderPlaces(places);
    setStatus(`找到 ${places.length} 个地点，请选择目的地`, 'success');
  } catch (error) {
    if (sequence !== state.searchSequence) return;
    renderResultsMessage('搜索失败', error?.message || '请检查网络后重试');
    setStatus(error?.message || '地点搜索失败', 'error');
    console.warn('Place search failed:', formatSafeErrorForLog(error));
  }
}

function renderResultsMessage(title, detail) {
  elements.results.replaceChildren();
  const wrapper = document.createElement('div');
  wrapper.className = 'empty-state';
  const strong = document.createElement('strong');
  strong.textContent = title;
  const span = document.createElement('span');
  span.textContent = detail;
  wrapper.append(strong, span);
  elements.results.append(wrapper);
}

function renderPlaces(places) {
  elements.results.replaceChildren();
  places.forEach((place, index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'result-item';
    const number = document.createElement('span');
    number.className = 'result-index';
    number.textContent = String(index + 1).padStart(2, '0');
    const copy = document.createElement('span');
    copy.className = 'result-copy';
    const name = document.createElement('strong');
    name.textContent = place.name;
    const address = document.createElement('span');
    address.textContent = place.address;
    copy.append(name, address);
    const arrow = document.createElement('span');
    arrow.className = 'result-arrow';
    arrow.textContent = '→';
    button.append(number, copy, arrow);
    button.addEventListener('click', () => {
      elements.results.querySelectorAll('.result-item').forEach(item => item.classList.remove('selected'));
      button.classList.add('selected');
      void selectPlaceAndPlan(place);
    });
    elements.results.append(button);
  });
}

async function selectPlaceAndPlan(place) {
  state.selectedPlace = place;
  state.route = null;
  state.hudRouteModel = null;
  elements.routeCard.classList.add('hidden');
  setStatus('正在获取当前位置…', 'working');
  try {
    const located = await getCurrentWgs84();
    state.lastWgs84 = located;
    setStatus('正在转换 GPS 坐标…', 'working');
    const origin = await coordinateConverter.convertWgs84ToGcj02(located);
    state.lastGcj02 = origin;
    setStatus('正在计算高德步行路线…', 'working');
    const response = await walkingClient.requestWalkingRoute({
      origin,
      destination: place.coordinate,
      destinationId: place.poiId,
    });
    state.route = routeParser.parse(response);
    state.hudRouteModel = createHudRouteModel(state.route);
    renderRoutePreview(place, state.route);
    setStatus('步行路线已准备好', 'success');
  } catch (error) {
    state.route = null;
    state.hudRouteModel = null;
    elements.routeCard.classList.add('hidden');
    setStatus(planningErrorMessage(error), 'error');
    console.warn('Route planning failed:', formatSafeErrorForLog(error));
  }
}

function renderRoutePreview(place, route) {
  const preview = createRoutePreviewModel(route);
  elements.routeDestination.textContent = place.name;
  elements.routeDistance.textContent = preview.distanceText;
  elements.routeDuration.textContent = `预计 ${preview.durationText}`;
  elements.routeAddress.textContent = place.address;
  elements.routeCard.classList.remove('hidden');
  elements.navigationCard.classList.add('hidden');
}

async function getCurrentWgs84() {
  const params = new URLSearchParams(window.location.search);
  if (params.has('lat') && params.has('lng')) {
    return Object.freeze({
      ...createWgs84Coordinate(params.get('lng'), params.get('lat')),
      timestamp: Date.now(),
      accuracyM: Math.max(0, Number(params.get('accuracy')) || 5),
    });
  }
  return locationProvider.getCurrentPosition();
}

function toTrackerPosition(gcj02, located) {
  return createPosition({
    lng: gcj02.lng,
    lat: gcj02.lat,
    datum: gcj02.datum,
    timestamp: located.timestamp || Date.now(),
    accuracyM: located.accuracyM,
  });
}

async function startNavigation() {
  if (!state.route || !state.selectedPlace || state.navigationActive) return;
  setStatus('正在定位并启动导航…', 'working');
  try {
    const located = await getCurrentWgs84();
    setStatus('正在转换 GPS 坐标…', 'working');
    const gcj02 = await coordinateConverter.convertWgs84ToGcj02(located);
    const trackerPosition = toTrackerPosition(gcj02, located);
    const tracker = new RouteTracker(state.route);
    const controller = new RerouteController({
      tracker,
      requestRoute: async ({ origin, destination, destinationId, signal }) => {
        const response = await walkingClient.requestWalkingRoute({ origin, destination, destinationId, signal });
        return routeParser.parse(response);
      },
    });

    state.navigationSessionId += 1;
    state.navigationActive = true;
    state.routeTracker = tracker;
    state.rerouteController = controller;
    state.lastWgs84 = located;
    state.lastGcj02 = gcj02;
    diagnostics.clear();
    state.hudImagePreviousProgress = null;
    state.hudImageRenderGate.reset();
    elements.routeCard.classList.add('hidden');
    elements.searchSection.classList.add('hidden');
    elements.navigationCard.classList.remove('hidden');
    elements.navigationDestination.textContent = state.selectedPlace.name;

    const snapshot = tracker.update(trackerPosition);
    await renderNavigation(snapshot, {
      enterHud: true,
      position: trackerPosition,
      diagnosticReason: 'navigation-started',
    });
    await startLocationLoop();
    setStatus(state.bridgeConnected ? '导航中 · G2 HUD 已连接' : '导航中 · 手机模式', 'success');
  } catch (error) {
    const message = error?.message || '启动导航失败';
    if (state.navigationActive) await rollbackNavigationStart();
    setStatus(message, 'error');
    console.warn('Navigation start failed:', formatSafeErrorForLog(error));
  }
}

async function rollbackNavigationStart() {
  state.navigationSessionId += 1;
  await clearLocationLoop();
  state.rerouteController?.cancel();
  state.rerouteController = null;
  state.routeTracker?.stop();
  state.routeTracker = null;
  state.navigationActive = false;
  await destroyHudImageAdapter();
  state.hudRenderer?.leave();
  elements.stopButton.textContent = '停止导航';
  elements.navigationCard.classList.add('hidden');
  elements.searchSection.classList.remove('hidden');
  if (state.route && state.selectedPlace) elements.routeCard.classList.remove('hidden');
  if (state.bridgeConnected && state.pageCreated) {
    try {
      await restoreWelcomeHud();
    } catch (error) {
      console.warn('HUD restore failed:', formatSafeErrorForLog(error));
    }
  }
}

async function startLocationLoop() {
  await clearLocationLoop();
  const params = new URLSearchParams(window.location.search);
  if (params.has('lat') && params.has('lng')) {
    state.simulatorTimer = setInterval(() => void processLocatedPosition(Object.freeze({
      ...state.lastWgs84,
      timestamp: Date.now(),
    })), NAVIGATION_DEFAULTS.navigationUpdateIntervalMs);
    return;
  }
  await locationProvider.startUpdates(
    position => void processLocatedPosition(position),
    error => setStatus(locationErrorMessage(error), 'error'),
  );
}

async function clearLocationLoop() {
  try {
    await locationProvider.stopUpdates();
  } catch (error) {
    console.warn('Location stop failed:', formatSafeErrorForLog(error));
  }
  if (state.simulatorTimer !== null) {
    clearInterval(state.simulatorTimer);
    state.simulatorTimer = null;
  }
  state.updateInFlight = false;
}

async function processLocatedPosition(located) {
  if (!located || !state.navigationActive || !state.routeTracker || state.updateInFlight) return;
  const sessionId = state.navigationSessionId;
  state.updateInFlight = true;
  try {
    const gcj02 = await coordinateConverter.convertWgs84ToGcj02(located);
    if (!state.navigationActive || sessionId !== state.navigationSessionId) return;
    state.lastWgs84 = located;
    state.lastGcj02 = gcj02;
    const trackerPosition = toTrackerPosition(gcj02, located);
    const snapshot = state.routeTracker.update(trackerPosition);
    await renderNavigation(snapshot, {
      position: trackerPosition,
      diagnosticReason: snapshot.rerouteNeeded ? 'off-route-threshold' : 'position',
    });

    if (snapshot.arrived) {
      await clearLocationLoop();
      state.rerouteController?.cancel();
      state.rerouteController = null;
      state.navigationActive = false;
      elements.stopButton.textContent = '完成导航';
      setStatus('已到达目的地', 'success');
      return;
    }
    if (snapshot.rerouteNeeded) startReroute(snapshot, trackerPosition, sessionId);
  } catch (error) {
    setStatus(error?.message || '定位更新失败，请检查网络', 'error');
    await renderHudModel(HudViewModel.error(error?.message));
    console.warn('Navigation update failed:', formatSafeErrorForLog(error));
  } finally {
    state.updateInFlight = false;
  }
}

function startReroute(snapshot, origin, sessionId) {
  if (!state.rerouteController || state.rerouteController.getStatus().inFlight) return;
  const controller = state.rerouteController;
  const operation = controller.handleSnapshot(snapshot, {
    origin,
    destination: state.selectedPlace.coordinate,
    destinationId: state.selectedPlace.poiId,
  });
  const immediateSnapshot = state.routeTracker.getSnapshot();
  void renderNavigation(immediateSnapshot, {
    position: origin,
    diagnosticReason: 'reroute-started',
  });
  if (immediateSnapshot.state === NavigationState.REROUTING) {
    setStatus('正在重新规划步行路线…', 'working');
  }

  void operation.then(async result => {
    if (sessionId !== state.navigationSessionId || controller !== state.rerouteController) return;
    await renderNavigation(result.snapshot, {
      position: origin,
      diagnosticReason: `reroute-${result.status}`,
    });
    if (result.status === 'succeeded') {
      state.route = state.routeTracker.route;
      state.hudRouteModel = createHudRouteModel(state.route);
      setStatus('已重新规划路线', 'success');
    } else if (result.status === 'failed') {
      setStatus(result.error || '重新规划失败，稍后可重试', 'error');
    } else if (result.status === 'cooldown') {
      setStatus('路线仍有偏离，等待重算冷却结束', 'error');
    }
  });
}

async function renderNavigation(snapshot, {
  enterHud = false,
  position = null,
  diagnosticReason = 'render',
} = {}) {
  const model = HudViewModel.fromSnapshot(snapshot, {
    route: state.routeTracker?.route ?? state.route,
    destinationName: state.selectedPlace?.name,
  });
  renderPhoneHud(model, snapshot);
  if (position) {
    diagnostics.record({ position, snapshot, hud: model, reason: diagnosticReason });
    renderDiagnosticsPanel();
  }
  if (!state.bridgeConnected || !state.hudRenderer) return model;
  try {
    if (enterHud || !state.hudRenderer.active) {
      const imageReady = await initializeHudImageForNavigation(model);
      if (!imageReady) await state.hudRenderer.enter(model);
    }
    else await state.hudRenderer.update(model);
    await updateDynamicHudRouteImage(position);
  } catch (error) {
    setStatus('G2 HUD 更新失败，手机导航继续', 'error');
    console.warn('HUD update failed:', formatSafeErrorForLog(error));
  }
  return model;
}

function toggleDiagnostics() {
  diagnostics.setEnabled(elements.diagnosticsEnabled.checked);
  elements.diagnosticsPanel.classList.toggle('hidden', !diagnostics.enabled);
  renderDiagnosticsPanel();
}

function clearDiagnostics() {
  diagnostics.clear();
  renderDiagnosticsPanel();
}

function renderDiagnosticsPanel() {
  const entries = diagnostics.list();
  elements.diagnosticsStatus.textContent = diagnostics.enabled
    ? `已开启 · ${entries.length} 条相对位置记录`
    : '默认关闭；仅在排查问题时临时开启。';
  if (!diagnostics.enabled) return;
  elements.diagnosticsLog.textContent = entries.length === 0
    ? '等待导航位置更新…'
    : entries.slice(-8).map(formatDiagnosticLine).join('\n');
  elements.exportDiagnosticsButton.disabled = entries.length === 0;
}

function formatDiagnosticLine(entry) {
  const time = entry.time.slice(11, 19);
  const offset = `东${entry.relativeEastM ?? '—'}m 北${entry.relativeNorthM ?? '—'}m`;
  return [
    time,
    offset,
    `精度${entry.accuracyM ?? '—'}m`,
    `step ${entry.stepIndex}`,
    `动作${entry.distanceToManeuverM ?? '—'}m`,
    `路线${entry.distanceToRouteM ?? '—'}m`,
    `偏航${entry.offRouteAccumulatedMs}ms`,
    entry.rerouteReason,
    `${entry.hud.distance}｜${entry.hud.current}｜${entry.hud.next}`,
  ].join(' · ');
}

function exportDiagnostics() {
  const blob = new Blob([diagnostics.exportText()], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `even-g2-navigation-diagnostics-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function renderPhoneHud(model, snapshot) {
  elements.phoneArrow.textContent = model.arrow;
  elements.phoneDistance.textContent = model.distanceText;
  elements.phoneCurrent.textContent = model.currentText;
  elements.phoneNext.textContent = model.nextText;
  elements.navigationProgress.textContent = snapshot?.arrived
    ? '导航完成'
    : `第 ${(snapshot?.stepIndex ?? 0) + 1}/${state.routeTracker?.route.steps.length ?? state.route?.steps.length ?? 0} 步`;
  const accuracy = snapshot?.diagnostics?.accuracyM;
  elements.navigationAccuracy.textContent = Number.isFinite(accuracy)
    ? `定位精度 ±${Math.round(accuracy)}m`
    : '定位精度 —';
}

async function renderHudModel(model) {
  renderPhoneHud(model, state.routeTracker?.getSnapshot());
  if (state.bridgeConnected && state.hudRenderer) await state.hudRenderer.update(model);
}

async function initializeHudImageForNavigation(textModel) {
  if (state.hudImageMode === HudRouteImageMode.OFF || !state.bridgeConnected || !state.hudRenderer) {
    return false;
  }
  await destroyHudImageAdapter();
  state.hudImageAdapter = state.hudRenderer.createImageAdapter({
    enabled: true,
    connected: state.bridgeConnected,
  });
  const capability = state.hudImageAdapter.probeCapabilities();
  if (!capability.supported) {
    state.hudImageAdapter = null;
    renderHudRouteImageState('当前 SDK/bridge 不支持路线图像，已回退文字 HUD');
    return false;
  }
  let testBitmap;
  try {
    testBitmap = renderHudImageTestFrame();
  } catch (error) {
    await state.hudImageAdapter.disable(error);
    state.hudImageAdapter = null;
    renderHudRouteImageState('固定测试帧生成失败，已回退文字 HUD');
    console.warn('HUD image disabled:', 'invalid-image-data');
    return false;
  }
  const result = await state.hudImageAdapter.initialize({ textModel, testBitmap });
  if (!result.ok) {
    state.hudImageAdapter = null;
    state.hudImageTestSent = false;
    elements.confirmHudImageTestButton.disabled = true;
    renderHudRouteImageState(result.error.message);
    console.warn('HUD image disabled:', result.error.code);
    return false;
  }
  state.hudImageTestSent = true;
  elements.confirmHudImageTestButton.disabled = false;
  renderHudRouteImageState(
    state.hudImageMode === HudRouteImageMode.TEST
      ? '固定测试帧已发送；请确认方向、尺寸、四级灰度和边框完整。'
      : state.hudImageTestConfirmed
        ? '测试帧已确认；动态路线已启用，文字 HUD 同时保留。'
        : '固定测试帧已发送；确认方向、尺寸、灰度和边框后才能显示动态路线。',
  );
  return true;
}

async function updateDynamicHudRouteImage(position) {
  if (state.hudImageMode !== HudRouteImageMode.DYNAMIC
    || !state.hudImageTestConfirmed
    || !position
    || !state.hudImageAdapter
    || !state.hudRouteModel) return;
  const adapter = state.hudImageAdapter;
  try {
    const geometry = buildHudRouteGeometry(state.hudRouteModel, position, {
      previousProgress: state.hudImagePreviousProgress,
    });
    state.hudImagePreviousProgress = geometry.progress;
    const frame = createHudBitmapFrame(state.hudRouteModel, geometry);
    const candidate = state.hudImageRenderGate.acceptIfNeeded(frame);
    if (!candidate.accepted) return;
    const result = await adapter.update(
      renderHudRouteLayerBitmap(frame, { canvasFactory: createBrowserCanvas }),
    );
    if (!result.ok) {
      state.hudImageAdapter = null;
      state.hudImageTestSent = false;
      elements.confirmHudImageTestButton.disabled = true;
      renderHudRouteImageState(result.error.message);
      console.warn('HUD image update disabled:', result.error.code);
    }
  } catch (error) {
    await adapter.disable(error);
    if (state.hudImageAdapter === adapter) state.hudImageAdapter = null;
    state.hudImageTestSent = false;
    elements.confirmHudImageTestButton.disabled = true;
    renderHudRouteImageState('路线图像生成失败，已回退文字 HUD');
    console.warn('HUD image update disabled:', 'invalid-image-data');
  }
}

function createBrowserCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

async function changeHudRouteImageMode(rawMode) {
  state.hudImageMode = writeHudRouteImageMode(rawMode);
  if (state.hudImageMode === HudRouteImageMode.OFF) {
    state.hudImageTestConfirmed = writeHudRouteImageTestConfirmed(false);
  }
  elements.hudRouteImageMode.value = state.hudImageMode;
  state.hudImagePreviousProgress = null;
  state.hudImageTestSent = false;
  elements.confirmHudImageTestButton.disabled = true;
  state.hudImageRenderGate.reset();
  await destroyHudImageAdapter();
  if (state.navigationActive && state.routeTracker && state.bridgeConnected) {
    await renderNavigation(state.routeTracker.getSnapshot(), { enterHud: true });
  }
  renderHudRouteImageState();
}

function confirmHudImageTestFrame() {
  if (!state.hudImageTestSent) return;
  state.hudImageTestConfirmed = writeHudRouteImageTestConfirmed(true);
  elements.confirmHudImageTestButton.disabled = true;
  renderHudRouteImageState('已确认固定测试帧；动态模式会在下一次有效位置更新时显示路线。');
}

async function destroyHudImageAdapter() {
  const adapter = state.hudImageAdapter;
  state.hudImageAdapter = null;
  if (adapter) await adapter.destroy();
  state.hudImageTestSent = false;
  if (elements.confirmHudImageTestButton) elements.confirmHudImageTestButton.disabled = true;
  state.hudImagePreviousProgress = null;
  state.hudImageRenderGate.reset();
}

function renderHudRouteImageState(override = '') {
  if (!elements.hudRouteImageStatus) return;
  elements.hudRouteImageStatus.textContent = override || (
    state.hudImageMode === HudRouteImageMode.OFF
      ? '已关闭；文字 HUD 始终保留。'
      : state.hudImageMode === HudRouteImageMode.TEST
        ? '固定测试帧模式；连接 G2 并开始导航后发送一次。'
        : state.hudImageTestConfirmed
          ? '动态模式已获测试帧确认；文字 HUD 同时保留。'
          : '动态模式；先发送并人工确认固定测试帧，之后才更新路线。'
  );
}

async function stopNavigation() {
  state.navigationSessionId += 1;
  await clearLocationLoop();
  state.rerouteController?.cancel();
  state.rerouteController = null;
  state.routeTracker?.stop();
  state.routeTracker = null;
  state.navigationActive = false;
  await destroyHudImageAdapter();
  state.hudRenderer?.leave();
  elements.stopButton.textContent = '停止导航';
  elements.navigationCard.classList.add('hidden');
  elements.searchSection.classList.remove('hidden');
  if (state.route && state.selectedPlace) elements.routeCard.classList.remove('hidden');
  if (state.bridgeConnected && state.pageCreated) await restoreWelcomeHud();
  setStatus('导航已停止', 'neutral');
}

async function initializeBridge() {
  try {
    const bridge = await waitForEvenAppBridge();
    state.bridge = bridge;
    state.hudRenderer = new EvenHubHudRenderer({ bridge });
    state.unsubscribers.push(bridge.onDeviceStatusChanged(status => void handleDeviceStatus(status)));
    state.unsubscribers.push(bridge.onEvenHubEvent(event => {
      if (event.textEvent?.eventType === 3 && state.navigationActive) void stopNavigation();
    }));
    const deviceInfo = await bridge.getDeviceInfo();
    if (deviceInfo?.status?.isConnected?.() || String(deviceInfo?.status?.connectType).toLowerCase() === 'connected') {
      await handleDeviceStatus({ connectType: 'connected' });
    }
  } catch {
    state.bridgeConnected = false;
    renderConnectionState();
  }
}

async function handleDeviceStatus(status) {
  const connected = String(status?.connectType ?? '').toLowerCase() === 'connected';
  state.bridgeConnected = connected;
  renderConnectionState();
  if (connected) {
    await ensureWelcomeHud();
    if (state.navigationActive && state.routeTracker) await renderNavigation(state.routeTracker.getSnapshot(), { enterHud: true });
  } else {
    state.hudImageAdapter?.setConnected(false);
    state.hudRenderer?.leave();
    state.pageCreated = false;
    if (state.navigationActive) setStatus('G2 已断开，手机导航继续', 'error');
  }
}

function renderConnectionState() {
  elements.connectionDot.classList.toggle('connected', state.bridgeConnected);
  elements.connectionText.textContent = state.bridgeConnected ? 'G2 已连接' : '手机模式';
}

function welcomeTextObjects() {
  return [
    { xPosition: 20, yPosition: 36, width: 536, height: 68, borderWidth: 0, borderColor: 0, borderRadius: 0, paddingLength: 0, containerID: 2001, containerName: 'welcome-title', isEventCapture: 0, content: 'EVEN G2 高德步行导航' },
    { xPosition: 20, yPosition: 125, width: 536, height: 90, borderWidth: 0, borderColor: 0, borderRadius: 0, paddingLength: 0, containerID: 2002, containerName: 'welcome-body', isEventCapture: 0, content: '请在手机上搜索中文目的地' },
  ];
}

async function ensureWelcomeHud() {
  if (!state.bridge || state.pageCreated) return;
  const result = await state.bridge.createStartUpPageContainer({
    containerTotalNum: 2,
    textObject: welcomeTextObjects(),
    imageObject: [],
  });
  state.pageCreated = result === 0;
}

async function restoreWelcomeHud() {
  await state.bridge.rebuildPageContainer(new RebuildPageContainer({
    containerTotalNum: 2,
    textObject: welcomeTextObjects(),
    imageObject: [],
  }));
}

function cleanupApplication() {
  state.navigationSessionId += 1;
  void clearLocationLoop();
  placeClient.cancel();
  void walkingClient.cancelCurrentRequest();
  state.rerouteController?.cancel();
  void state.hudImageAdapter?.destroy();
  state.hudRenderer?.leave();
  for (const unsubscribe of state.unsubscribers.splice(0)) unsubscribe?.();
  if (state.bridgeConnected) void state.bridge?.shutDownPageContainer(0);
}

function renderMockScenarioControls() {
  for (const [key, scenario] of Object.entries(MOCK_HUD_SCENARIOS)) {
    for (const container of [elements.scenarioButtons, elements.mockPageButtons]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.scenario = key;
      button.textContent = scenario.label;
      button.addEventListener('click', () => selectMockScenario(key));
      container.append(button);
    }
  }
  selectMockScenario('right-turn');
}

function selectMockScenario(key) {
  const scenario = MOCK_HUD_SCENARIOS[key] ?? MOCK_HUD_SCENARIOS['right-turn'];
  document.querySelectorAll('[data-scenario]').forEach(button => button.classList.toggle('active', button.dataset.scenario === key));
  renderHudStage(elements.settingsHudStage, scenario.model);
  renderHudStage(elements.mockHudStage, scenario.model);
}

function renderHudStage(stage, model) {
  if (!stage) return;
  stage.querySelector('[data-hud="arrow"]').textContent = model.arrow;
  stage.querySelector('[data-hud="distance"]').textContent = model.distanceText;
  stage.querySelector('[data-hud="current"]').textContent = model.currentText;
  stage.querySelector('[data-hud="next"]').textContent = model.nextText;
}

function showMockHudPage(scenarioKey) {
  elements.appShell.classList.add('hidden');
  elements.mockHudPage.classList.remove('hidden');
  selectMockScenario(scenarioKey);
}

function showMockPhonePage() {
  elements.keyGate.classList.add('hidden');
  elements.searchSection.classList.add('hidden');
  elements.routeCard.classList.add('hidden');
  elements.navigationCard.classList.remove('hidden');
  elements.navigationDestination.textContent = '深圳市民中心';
  const scenario = MOCK_HUD_SCENARIOS['right-turn'];
  state.routeTracker = { route: { steps: [{}, {}, {}, {}] } };
  renderPhoneHud(scenario.model, {
    stepIndex: 1,
    diagnostics: { accuracyM: 8 },
  });
  setStatus('导航中 · G2 HUD 已连接', 'success');
  elements.connectionDot.classList.add('connected');
  elements.connectionText.textContent = 'G2 已连接';
}
