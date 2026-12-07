import { Maneuver } from '../amap/route-model.js';
import { resolveHudBitmapConfig } from './bitmap-config.js';

const PALETTE = Object.freeze({
  background: '#ffffff',
  primary: '#000000',
  route: '#222222',
  visitedRoute: '#989898',
  secondary: '#777777',
  divider: '#dddddd',
});

/**
 * Render one normalized HudBitmapFrame onto an offscreen Canvas-compatible
 * surface. The output has no bridge dependency and can be PNG-encoded later.
 *
 * @param {object} frame
 * @param {{canvasFactory?:(width:number,height:number)=>any,config?:object}} [options]
 */
export function renderHudBitmap(frame, options = {}) {
  assertBitmapFrame(frame);
  const config = resolveHudBitmapConfig(options.config);
  const canvas = (options.canvasFactory ?? createBrowserCanvas)(
    config.outputWidthPx,
    config.outputHeightPx,
  );
  const context = canvas?.getContext?.('2d');
  if (!context) throw new TypeError('当前环境不支持离屏 2D Canvas');
  const scaleX = config.outputWidthPx / config.logicalWidthPx;
  const scaleY = config.outputHeightPx / config.logicalHeightPx;
  context.save();
  context.scale(scaleX, scaleY);
  paintLogicalHud(context, frame, config);
  context.restore();
  const imageData = context.getImageData(0, 0, config.outputWidthPx, config.outputHeightPx);
  quantizeToFourGrayLevels(imageData.data);
  context.putImageData(imageData, 0, 0);
  const pixels = imageData.data;
  return Object.freeze({
    canvas,
    width: config.outputWidthPx,
    height: config.outputHeightPx,
    pixels,
    rawRgbaByteLength: pixels.byteLength,
    gray8ByteLength: config.outputWidthPx * config.outputHeightPx,
    gray4ByteLength: Math.ceil(config.outputWidthPx * config.outputHeightPx / 2),
    signature: frame.signature,
  });
}

/**
 * Rasterize only the route layer for the SDK 0.0.12 image-container maximum.
 * Text remains in native text containers as the coexistence/fallback layer.
 *
 * @param {object} frame
 * @param {{canvasFactory?:(width:number,height:number)=>any}} [options]
 */
export function renderHudRouteLayerBitmap(frame, options = {}) {
  assertBitmapFrame(frame);
  const width = 288;
  const height = 144;
  const canvas = (options.canvasFactory ?? createBrowserCanvas)(width, height);
  const context = canvas?.getContext?.('2d');
  if (!context) throw new TypeError('当前环境不支持离屏 2D Canvas');
  const config = Object.freeze({
    logicalWidthPx: width,
    logicalHeightPx: height,
    mapLeftPx: 0,
    mapTopPx: 0,
    mapWidthPx: width,
    mapHeightPx: height,
    routeLineWidthPx: 7,
    visitedRouteLineWidthPx: 5,
    currentMarkerRadiusPx: 8,
    nextTurnMarkerRadiusPx: 8,
  });
  context.fillStyle = PALETTE.background;
  context.fillRect(0, 0, width, height);
  const map = createMapTransform(frame, config);
  paintRoute(context, frame, map, config);
  paintNextTurnMarker(context, frame.nextTurnMarker, map, config);
  paintCurrentMarker(context, frame.currentMarker, map, config);
  return finalizeRenderedCanvas(canvas, context, width, height, frame.signature);
}

/**
 * Fixed asymmetric frame used before any dynamic route image is enabled. It
 * makes orientation, bounds, four gray levels and truncation visually obvious.
 */
export function renderHudImageTestFrame(options = {}) {
  const width = 288;
  const height = 144;
  const canvas = (options.canvasFactory ?? createBrowserCanvas)(width, height);
  const context = canvas?.getContext?.('2d');
  if (!context) throw new TypeError('当前环境不支持离屏 2D Canvas');
  context.fillStyle = PALETTE.background;
  context.fillRect(0, 0, width, height);
  context.strokeStyle = PALETTE.primary;
  context.lineWidth = 6;
  context.strokeRect(4, 4, width - 8, height - 8);
  context.fillStyle = PALETTE.primary;
  context.beginPath();
  context.moveTo(28, 114);
  context.lineTo(28, 34);
  context.lineTo(17, 49);
  context.lineTo(28, 18);
  context.lineTo(39, 49);
  context.lineTo(28, 34);
  context.fill();
  context.fillStyle = '#555555';
  context.fillRect(62, 28, 70, 18);
  context.fillStyle = '#aaaaaa';
  context.fillRect(62, 63, 116, 18);
  context.fillStyle = PALETTE.primary;
  context.beginPath();
  context.arc(232, 96, 22, 0, Math.PI * 2);
  context.stroke();
  context.beginPath();
  context.arc(232, 96, 5, 0, Math.PI * 2);
  context.fill();
  return finalizeRenderedCanvas(canvas, context, width, height, 'even-hud-image-test-v1');
}

/** Encode a rendered canvas as deterministic PNG bytes where supported. */
export async function encodeHudBitmapPng(rendered) {
  if (typeof rendered?.canvas?.toBuffer === 'function') {
    return Uint8Array.from(rendered.canvas.toBuffer('image/png'));
  }
  if (typeof rendered?.canvas?.convertToBlob === 'function') {
    const blob = await rendered.canvas.convertToBlob({ type: 'image/png' });
    return new Uint8Array(await blob.arrayBuffer());
  }
  if (typeof rendered?.canvas?.toDataURL === 'function') {
    const base64 = rendered.canvas.toDataURL('image/png').split(',')[1] ?? '';
    return decodeBase64(base64);
  }
  throw new TypeError('当前 Canvas 无法编码 PNG');
}

/**
 * Small stateful gate around the pure renderer. It skips identical content and
 * enforces a maximum refresh rate without being tied to location callbacks.
 */
export class HudBitmapRenderGate {
  /**
   * @param {{minimumFrameIntervalMs?:number,now?:()=>number}} [options]
   */
  constructor({ minimumFrameIntervalMs, now = () => performance.now() } = {}) {
    const defaults = resolveHudBitmapConfig();
    this.minimumFrameIntervalMs = Number.isFinite(Number(minimumFrameIntervalMs))
      ? Math.max(0, Number(minimumFrameIntervalMs))
      : defaults.minimumFrameIntervalMs;
    this.now = now;
    this.lastSignature = null;
    this.lastRenderAtMs = Number.NEGATIVE_INFINITY;
  }

  renderIfNeeded(frame, options = {}) {
    const nowMs = Number(options.nowMs ?? this.now());
    const decision = this.#evaluate(frame, nowMs);
    if (!decision.accepted) {
      return Object.freeze({ rendered: false, reason: decision.reason, bitmap: null });
    }
    const bitmap = renderHudBitmap(frame, options);
    this.#commit(frame, nowMs);
    return Object.freeze({ rendered: true, reason: 'changed', bitmap });
  }

  /**
   * Reserve a frame for an alternate renderer, such as the SDK-sized 288×144
   * route layer, without needlessly drawing the full 576×288 preview first.
   */
  acceptIfNeeded(frame, { nowMs = this.now() } = {}) {
    const timestamp = Number(nowMs);
    const decision = this.#evaluate(frame, timestamp);
    if (!decision.accepted) return decision;
    this.#commit(frame, timestamp);
    return Object.freeze({ accepted: true, reason: 'changed' });
  }

  reset() {
    this.lastSignature = null;
    this.lastRenderAtMs = Number.NEGATIVE_INFINITY;
  }

  #evaluate(frame, nowMs) {
    if (frame.signature === this.lastSignature) {
      return Object.freeze({ accepted: false, reason: 'unchanged' });
    }
    if (nowMs - this.lastRenderAtMs < this.minimumFrameIntervalMs) {
      return Object.freeze({ accepted: false, reason: 'throttled' });
    }
    return Object.freeze({ accepted: true, reason: 'changed' });
  }

  #commit(frame, nowMs) {
    this.lastSignature = frame.signature;
    this.lastRenderAtMs = nowMs;
  }
}

function paintLogicalHud(context, frame, config) {
  context.fillStyle = PALETTE.background;
  context.fillRect(0, 0, config.logicalWidthPx, config.logicalHeightPx);
  context.fillStyle = PALETTE.divider;
  context.fillRect(config.dividerXPx, config.safeMarginPx, 2, config.logicalHeightPx - config.safeMarginPx * 2);
  const map = createMapTransform(frame, config);
  paintRoute(context, frame, map, config);
  paintNextTurnMarker(context, frame.nextTurnMarker, map, config);
  paintCurrentMarker(context, frame.currentMarker, map, config);
  paintInfo(context, frame, config);
}

function createMapTransform(frame, config) {
  const metricPoints = [
    ...frame.routePath,
    frame.currentMarker,
    ...(frame.nextTurnMarker ? [frame.nextTurnMarker] : []),
  ];
  const bounds = metricPoints.reduce((result, point) => ({
    minX: Math.min(result.minX, point.xM),
    minY: Math.min(result.minY, point.yM),
    maxX: Math.max(result.maxX, point.xM),
    maxY: Math.max(result.maxY, point.yM),
  }), {
    minX: Number.POSITIVE_INFINITY,
    minY: Number.POSITIVE_INFINITY,
    maxX: Number.NEGATIVE_INFINITY,
    maxY: Number.NEGATIVE_INFINITY,
  });
  const routePaddingPx = 18;
  const innerWidthPx = config.mapWidthPx - routePaddingPx * 2;
  const innerHeightPx = config.mapHeightPx - routePaddingPx * 2;
  const spanX = Math.max(20, bounds.maxX - bounds.minX);
  const spanY = Math.max(20, bounds.maxY - bounds.minY);
  const pixelsPerMeter = Math.min(innerWidthPx / spanX, innerHeightPx / spanY);
  const centerX = (bounds.minX + bounds.maxX) / 2;
  const centerY = (bounds.minY + bounds.maxY) / 2;
  return Object.freeze({
    map(point) {
      return {
        x: config.mapLeftPx + config.mapWidthPx / 2 + (point.xM - centerX) * pixelsPerMeter,
        y: config.mapTopPx + config.mapHeightPx / 2 - (point.yM - centerY) * pixelsPerMeter,
      };
    },
  });
}

function paintRoute(context, frame, map, config) {
  context.save();
  context.beginPath();
  context.rect(config.mapLeftPx, config.mapTopPx, config.mapWidthPx, config.mapHeightPx);
  context.clip();
  context.lineCap = 'round';
  context.lineJoin = 'round';

  for (let index = 1; index < frame.routePath.length; index += 1) {
    const from = frame.routePath[index - 1];
    const to = frame.routePath[index];
    if (to.moveTo) continue;
    const fromPixel = map.map(from);
    const toPixel = map.map(to);
    const visited = (from.routeAlongM + to.routeAlongM) / 2 < frame.routeProgressM;
    context.beginPath();
    context.moveTo(fromPixel.x, fromPixel.y);
    context.lineTo(toPixel.x, toPixel.y);
    context.strokeStyle = visited ? PALETTE.visitedRoute : PALETTE.route;
    context.lineWidth = visited ? config.visitedRouteLineWidthPx : config.routeLineWidthPx;
    context.stroke();
  }
  context.restore();
}

function paintCurrentMarker(context, marker, map, config) {
  const point = map.map(marker);
  context.beginPath();
  context.arc(point.x, point.y, config.currentMarkerRadiusPx, 0, Math.PI * 2);
  context.fillStyle = PALETTE.background;
  context.fill();
  context.lineWidth = 5;
  context.strokeStyle = PALETTE.primary;
  context.stroke();
  context.beginPath();
  context.arc(point.x, point.y, 3, 0, Math.PI * 2);
  context.fillStyle = PALETTE.primary;
  context.fill();
}

function paintNextTurnMarker(context, marker, map, config) {
  if (!marker) return;
  const point = map.map(marker);
  const radius = config.nextTurnMarkerRadiusPx;
  context.save();
  context.translate(point.x, point.y);
  context.rotate(Math.PI / 4);
  context.fillStyle = PALETTE.background;
  context.fillRect(-radius, -radius, radius * 2, radius * 2);
  context.strokeStyle = PALETTE.primary;
  context.lineWidth = 4;
  context.strokeRect(-radius, -radius, radius * 2, radius * 2);
  context.restore();
}

function paintInfo(context, frame, config) {
  const arrowCenterX = config.infoLeftPx + 29;
  const arrowCenterY = config.infoTopPx + 34;
  paintArrow(context, frame.arrowKey, arrowCenterX, arrowCenterY, config.arrowSizePx);

  context.fillStyle = PALETTE.primary;
  context.font = `700 ${config.distanceFontPx}px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
  context.textBaseline = 'middle';
  context.fillText(
    fitSingleLine(context, frame.distanceText, config.infoWidthPx - 68),
    config.infoLeftPx + 66,
    arrowCenterY,
  );

  context.textBaseline = 'top';
  context.fillStyle = PALETTE.primary;
  context.font = `700 ${config.currentFontPx}px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
  const currentLines = fitTextLines(context, frame.currentInstruction, config.infoWidthPx, 2);
  currentLines.forEach((line, index) => {
    context.fillText(line, config.infoLeftPx, config.infoTopPx + 78 + index * 39);
  });

  if (frame.nextInstruction) {
    context.fillStyle = PALETTE.secondary;
    context.font = `500 ${config.nextFontPx}px "Microsoft YaHei", "Noto Sans CJK SC", sans-serif`;
    context.fillText(
      fitSingleLine(context, frame.nextInstruction, config.infoWidthPx),
      config.infoLeftPx,
      config.infoTopPx + config.infoHeightPx - 30,
    );
  }
}

function paintArrow(context, maneuver, centerX, centerY, size) {
  const half = size / 2;
  context.save();
  context.translate(centerX, centerY);
  context.strokeStyle = PALETTE.primary;
  context.fillStyle = PALETTE.primary;
  context.lineWidth = 7;
  context.lineCap = 'square';
  context.lineJoin = 'miter';

  if (maneuver === Maneuver.ARRIVE) {
    context.beginPath();
    context.moveTo(-half * 0.75, 0);
    context.lineTo(-half * 0.2, half * 0.55);
    context.lineTo(half * 0.8, -half * 0.65);
    context.stroke();
  } else if (maneuver === Maneuver.UTURN) {
    context.beginPath();
    context.moveTo(half * 0.65, half * 0.8);
    context.lineTo(half * 0.65, -half * 0.1);
    context.arc(0, -half * 0.1, half * 0.65, 0, Math.PI, true);
    context.lineTo(-half * 0.65, half * 0.35);
    context.stroke();
    context.beginPath();
    context.moveTo(-half, half * 0.1);
    context.lineTo(-half * 0.65, half * 0.65);
    context.lineTo(-half * 0.3, half * 0.1);
    context.fill();
  } else {
    context.rotate(maneuverRotation(maneuver) * Math.PI / 180);
    context.beginPath();
    context.moveTo(0, half * 0.85);
    context.lineTo(0, -half * 0.55);
    context.stroke();
    context.beginPath();
    context.moveTo(-half * 0.45, -half * 0.25);
    context.lineTo(0, -half * 0.85);
    context.lineTo(half * 0.45, -half * 0.25);
    context.fill();
  }
  context.restore();
}

function maneuverRotation(maneuver) {
  if (maneuver === Maneuver.LEFT) return -90;
  if (maneuver === Maneuver.RIGHT) return 90;
  if (maneuver === Maneuver.SLIGHT_LEFT) return -45;
  if (maneuver === Maneuver.SLIGHT_RIGHT) return 45;
  return 0;
}

function fitTextLines(context, text, maxWidth, maxLines) {
  const characters = Array.from(String(text ?? '').trim());
  const lines = [];
  let current = '';
  for (let index = 0; index < characters.length; index += 1) {
    const candidate = current + characters[index];
    if (current && context.measureText(candidate).width > maxWidth) {
      lines.push(current);
      current = characters[index];
      if (lines.length === maxLines - 1) {
        const remainder = current + characters.slice(index + 1).join('');
        lines.push(fitSingleLine(context, remainder, maxWidth));
        return lines;
      }
    } else {
      current = candidate;
    }
  }
  if (current || lines.length === 0) lines.push(current);
  return lines.slice(0, maxLines);
}

function fitSingleLine(context, text, maxWidth) {
  const characters = Array.from(String(text ?? '').trim());
  if (context.measureText(characters.join('')).width <= maxWidth) return characters.join('');
  const ellipsis = '…';
  while (characters.length > 1
    && context.measureText(`${characters.join('')}${ellipsis}`).width > maxWidth) {
    characters.pop();
  }
  return `${characters.join('')}${ellipsis}`;
}

function createBrowserCanvas(width, height) {
  if (typeof globalThis.OffscreenCanvas === 'function') {
    return new globalThis.OffscreenCanvas(width, height);
  }
  const canvas = globalThis.document?.createElement?.('canvas');
  if (!canvas) return null;
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function decodeBase64(base64) {
  if (typeof globalThis.atob === 'function') {
    return Uint8Array.from(globalThis.atob(base64), character => character.charCodeAt(0));
  }
  throw new TypeError('当前环境无法解码 Canvas PNG');
}

function quantizeToFourGrayLevels(pixels) {
  for (let index = 0; index < pixels.length; index += 4) {
    const luminance = pixels[index] * 0.2126
      + pixels[index + 1] * 0.7152
      + pixels[index + 2] * 0.0722;
    const gray = Math.max(0, Math.min(255, Math.round(luminance / 85) * 85));
    pixels[index] = gray;
    pixels[index + 1] = gray;
    pixels[index + 2] = gray;
    pixels[index + 3] = 255;
  }
}

function finalizeRenderedCanvas(canvas, context, width, height, signature) {
  const imageData = context.getImageData(0, 0, width, height);
  quantizeToFourGrayLevels(imageData.data);
  context.putImageData(imageData, 0, 0);
  return Object.freeze({
    canvas,
    width,
    height,
    pixels: imageData.data,
    rawRgbaByteLength: imageData.data.byteLength,
    gray8ByteLength: width * height,
    gray4ByteLength: Math.ceil(width * height / 2),
    signature,
  });
}

function assertBitmapFrame(frame) {
  if (frame?.schemaVersion !== 1 || !Array.isArray(frame.routePath) || !frame.currentMarker) {
    throw new TypeError('位图渲染器只接受归一化 HudBitmapFrame');
  }
}
