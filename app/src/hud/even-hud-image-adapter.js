import {
  ImageContainerProperty,
  ImageRawDataUpdate,
  ImageRawDataUpdateResult,
} from '@evenrealities/even_hub_sdk';

export const EVEN_HUD_IMAGE_CONTAINER = Object.freeze({
  id: 2101,
  name: 'nav-route-image',
  xPosition: 0,
  yPosition: 72,
  width: 288,
  height: 144,
});

export const EvenHudImageState = Object.freeze({
  IDLE: 'idle',
  READY: 'ready',
  ACTIVE: 'active',
  DISABLED: 'disabled',
  DESTROYED: 'destroyed',
});

export const EvenHudImageErrorCode = Object.freeze({
  FEATURE_DISABLED: 'feature-disabled',
  BRIDGE_UNAVAILABLE: 'bridge-unavailable',
  BRIDGE_NOT_READY: 'bridge-not-ready',
  GLASSES_DISCONNECTED: 'glasses-disconnected',
  CAPABILITY_UNAVAILABLE: 'capability-unavailable',
  CONTAINER_CREATE_FAILED: 'container-create-failed',
  INVALID_IMAGE_DATA: 'invalid-image-data',
  IMAGE_EXCEPTION: 'image-exception',
  IMAGE_SIZE_INVALID: 'image-size-invalid',
  IMAGE_TO_GRAY4_FAILED: 'image-to-gray4-failed',
  SEND_FAILED: 'send-failed',
  DESTROYED: 'destroyed',
});

export class EvenHudImageError extends Error {
  constructor(code, message, { cause = null } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'EvenHudImageError';
    this.code = code;
  }
}

/**
 * The only route-image module allowed to call Even bridge image APIs.
 * Container page composition is injected so native text HUD remains owned by
 * EvenHubHudRenderer and can be rebuilt as a fallback.
 */
export class EvenHudImageAdapter {
  /**
   * @param {{bridge?:object,enabled?:boolean,connected?:boolean,rebuildWithImage?:(model:object,container:ImageContainerProperty)=>Promise<boolean>,rebuildTextOnly?:()=>Promise<boolean>}} [options]
   */
  constructor({
    bridge,
    enabled = false,
    connected = false,
    rebuildWithImage,
    rebuildTextOnly,
  } = {}) {
    this.bridge = bridge ?? null;
    this.enabled = Boolean(enabled);
    this.connected = Boolean(connected);
    this.rebuildWithImage = rebuildWithImage;
    this.rebuildTextOnly = rebuildTextOnly;
    /** @type {string} */
    this.state = EvenHudImageState.IDLE;
    this.initialized = false;
    this.destroyed = false;
    this.lastSignature = null;
    this.lastError = null;
    /** @type {Promise<unknown>} */
    this.queue = Promise.resolve();
  }

  probeCapabilities() {
    const reasons = [];
    if (!this.enabled) reasons.push(EvenHudImageErrorCode.FEATURE_DISABLED);
    if (!this.bridge) reasons.push(EvenHudImageErrorCode.BRIDGE_UNAVAILABLE);
    if (this.bridge?._ready === false) reasons.push(EvenHudImageErrorCode.BRIDGE_NOT_READY);
    if (typeof this.bridge?.rebuildPageContainer !== 'function'
      || typeof this.bridge?.updateImageRawData !== 'function') {
      reasons.push(EvenHudImageErrorCode.CAPABILITY_UNAVAILABLE);
    }
    if (typeof this.rebuildWithImage !== 'function'
      || typeof this.rebuildTextOnly !== 'function') {
      reasons.push(EvenHudImageErrorCode.CAPABILITY_UNAVAILABLE);
    }
    return Object.freeze({
      supported: reasons.length === 0,
      reasons: Object.freeze([...new Set(reasons)]),
      sdkContract: Object.freeze({
        imageData: 'gray8-uint8array',
        updateResult: 'ImageRawDataUpdateResult',
        width: EVEN_HUD_IMAGE_CONTAINER.width,
        height: EVEN_HUD_IMAGE_CONTAINER.height,
        rawByteLength: EVEN_HUD_IMAGE_CONTAINER.width * EVEN_HUD_IMAGE_CONTAINER.height,
      }),
    });
  }

  setConnected(connected) {
    this.connected = Boolean(connected);
    if (!this.connected && this.state === EvenHudImageState.ACTIVE) {
      this.state = EvenHudImageState.READY;
    }
  }

  initialize({ textModel, testBitmap }) {
    return this.#enqueue(async () => {
      if (this.destroyed) return this.#failure(EvenHudImageErrorCode.DESTROYED);
      if (this.initialized) {
        return Object.freeze({ ok: true, repeated: true, state: this.state });
      }
      const capability = this.probeCapabilities();
      if (!capability.supported) {
        return this.#failure(capability.reasons[0], null, { disable: false });
      }
      if (!this.connected) return this.#failure(EvenHudImageErrorCode.GLASSES_DISCONNECTED, null, { disable: false });
      if (!textModel || !testBitmap) return this.#failure(EvenHudImageErrorCode.INVALID_IMAGE_DATA);

      try {
        const rebuilt = await this.rebuildWithImage(textModel, this.createContainer());
        if (rebuilt !== true) return await this.#failAndFallback(EvenHudImageErrorCode.CONTAINER_CREATE_FAILED);
        this.initialized = true;
        this.state = EvenHudImageState.READY;
        const result = await this.#sendBitmap(testBitmap, { force: true });
        if (!result.ok) return await this.#fallbackAfterFailure(result);
        return Object.freeze({ ...result, initialized: true });
      } catch (error) {
        return await this.#failAndFallback(classifyThrownBridgeError(error), error);
      }
    });
  }

  update(bitmap) {
    return this.#enqueue(async () => {
      if (this.destroyed) return this.#failure(EvenHudImageErrorCode.DESTROYED, null, { disable: false });
      if (!this.enabled || this.state === EvenHudImageState.DISABLED) {
        return this.#failure(EvenHudImageErrorCode.FEATURE_DISABLED, null, { disable: false });
      }
      if (!this.initialized) return this.#failure(EvenHudImageErrorCode.BRIDGE_NOT_READY, null, { disable: false });
      if (!this.connected) return this.#failure(EvenHudImageErrorCode.GLASSES_DISCONNECTED, null, { disable: false });
      try {
        const result = await this.#sendBitmap(bitmap);
        return result.ok ? result : await this.#fallbackAfterFailure(result);
      } catch (error) {
        return await this.#failAndFallback(classifyThrownBridgeError(error), error);
      }
    });
  }

  disable(error = null) {
    return this.#enqueue(async () => {
      this.lastError = error instanceof EvenHudImageError
        ? error
        : error
          ? new EvenHudImageError(
            EvenHudImageErrorCode.INVALID_IMAGE_DATA,
            imageErrorMessage(EvenHudImageErrorCode.INVALID_IMAGE_DATA),
            { cause: error },
          )
          : null;
      this.enabled = false;
      this.initialized = false;
      this.lastSignature = null;
      this.state = EvenHudImageState.DISABLED;
      try {
        if (this.connected && typeof this.rebuildTextOnly === 'function') {
          await this.rebuildTextOnly();
        }
      } catch {
        // Text renderer remains the source of truth and may retry independently.
      }
      return Object.freeze({ ok: true, state: this.state });
    });
  }

  destroy() {
    return this.#enqueue(async () => {
      if (this.destroyed) return Object.freeze({ ok: true, repeated: true, state: this.state });
      this.destroyed = true;
      this.enabled = false;
      this.initialized = false;
      this.lastSignature = null;
      this.state = EvenHudImageState.DESTROYED;
      try {
        if (this.connected && typeof this.rebuildTextOnly === 'function') {
          await this.rebuildTextOnly();
        }
      } catch {
        // Destruction is best-effort; the caller owns full page lifecycle.
      }
      return Object.freeze({ ok: true, state: this.state });
    });
  }

  createContainer() {
    return new ImageContainerProperty({
      xPosition: EVEN_HUD_IMAGE_CONTAINER.xPosition,
      yPosition: EVEN_HUD_IMAGE_CONTAINER.yPosition,
      width: EVEN_HUD_IMAGE_CONTAINER.width,
      height: EVEN_HUD_IMAGE_CONTAINER.height,
      containerID: EVEN_HUD_IMAGE_CONTAINER.id,
      containerName: EVEN_HUD_IMAGE_CONTAINER.name,
    });
  }

  async #sendBitmap(bitmap, { force = false } = {}) {
    const imageData = bitmapToGray8(bitmap);
    if (!force && bitmap.signature && bitmap.signature === this.lastSignature) {
      return Object.freeze({ ok: true, skipped: true, state: this.state });
    }
    const rawResult = await this.bridge.updateImageRawData(new ImageRawDataUpdate({
      containerID: EVEN_HUD_IMAGE_CONTAINER.id,
      containerName: EVEN_HUD_IMAGE_CONTAINER.name,
      imageData,
    }));
    const normalizedResult = ImageRawDataUpdateResult.normalize(rawResult);
    if (!ImageRawDataUpdateResult.isSuccess(normalizedResult)) {
      return this.#failure(resultToErrorCode(normalizedResult));
    }
    this.state = EvenHudImageState.ACTIVE;
    this.lastSignature = bitmap.signature ?? `${bitmap.width}x${bitmap.height}:${imageData[0]}:${imageData.at(-1)}`;
    this.lastError = null;
    return Object.freeze({ ok: true, skipped: false, state: this.state, result: normalizedResult });
  }

  #failure(code, cause = null, { disable = true } = {}) {
    const error = new EvenHudImageError(code, imageErrorMessage(code), { cause });
    this.lastError = error;
    if (disable && !this.destroyed) {
      this.enabled = false;
      this.initialized = false;
      this.state = EvenHudImageState.DISABLED;
    }
    return Object.freeze({ ok: false, state: this.state, error });
  }

  async #failAndFallback(code, cause = null) {
    const result = this.#failure(code, cause);
    await this.#rebuildFallback();
    return result;
  }

  async #fallbackAfterFailure(result) {
    await this.#rebuildFallback();
    return result;
  }

  async #rebuildFallback() {
    try {
      if (this.connected && typeof this.rebuildTextOnly === 'function') {
        await this.rebuildTextOnly();
      }
    } catch {
      // The native text renderer may retry independently on the next update.
    }
  }

  /**
   * @template T
   * @param {()=>Promise<T>|T} operation
   * @returns {Promise<T>}
   */
  #enqueue(operation) {
    const next = this.queue.then(operation, operation);
    this.queue = next.catch(() => {});
    return next;
  }
}

function bitmapToGray8(bitmap) {
  if (!bitmap || bitmap.width !== 288 || bitmap.height !== 144) {
    throw new EvenHudImageError(
      EvenHudImageErrorCode.INVALID_IMAGE_DATA,
      '路线图像必须是 288×144',
    );
  }
  validateFourGrayRgba(bitmap.pixels, bitmap.width, bitmap.height);
  const gray8 = new Uint8Array(bitmap.width * bitmap.height);
  for (let source = 0, target = 0; source < bitmap.pixels.length; source += 4, target += 1) {
    gray8[target] = bitmap.pixels[source];
  }
  return gray8;
}

function validateFourGrayRgba(pixels, width, height) {
  const validType = pixels instanceof Uint8Array || pixels instanceof Uint8ClampedArray;
  const expectedLength = width * height * 4;
  if (!validType || pixels.byteLength !== expectedLength) {
    throw new EvenHudImageError(
      EvenHudImageErrorCode.INVALID_IMAGE_DATA,
      '路线图像 RGBA 数据长度无效',
    );
  }
  for (let index = 0; index < pixels.length; index += 4) {
    const red = pixels[index];
    const green = pixels[index + 1];
    const blue = pixels[index + 2];
    const alpha = pixels[index + 3];
    if (red !== green || red !== blue || alpha !== 255
      || (red !== 0 && red !== 85 && red !== 170 && red !== 255)) {
      throw new EvenHudImageError(
        EvenHudImageErrorCode.INVALID_IMAGE_DATA,
        '路线图像必须是四级灰度不透明 RGBA',
      );
    }
  }
}

function resultToErrorCode(result) {
  if (ImageRawDataUpdateResult.isImageException(result)) return EvenHudImageErrorCode.IMAGE_EXCEPTION;
  if (ImageRawDataUpdateResult.isImageSizeInvalid(result)) return EvenHudImageErrorCode.IMAGE_SIZE_INVALID;
  if (ImageRawDataUpdateResult.isImageToGray4Failed(result)) return EvenHudImageErrorCode.IMAGE_TO_GRAY4_FAILED;
  return EvenHudImageErrorCode.SEND_FAILED;
}

function classifyThrownBridgeError(error) {
  if (error instanceof EvenHudImageError) return error.code;
  const message = String(error?.message ?? '').toLowerCase();
  if (message.includes('connect') || message.includes('disconnect')) {
    return EvenHudImageErrorCode.GLASSES_DISCONNECTED;
  }
  return EvenHudImageErrorCode.SEND_FAILED;
}

function imageErrorMessage(code) {
  const messages = {
    [EvenHudImageErrorCode.FEATURE_DISABLED]: '路线骨架未启用，继续使用文字 HUD',
    [EvenHudImageErrorCode.BRIDGE_UNAVAILABLE]: 'Even bridge 不可用，继续使用文字 HUD',
    [EvenHudImageErrorCode.BRIDGE_NOT_READY]: '路线图像容器尚未初始化',
    [EvenHudImageErrorCode.GLASSES_DISCONNECTED]: 'G2 未连接，继续使用手机和文字导航',
    [EvenHudImageErrorCode.CAPABILITY_UNAVAILABLE]: '当前 SDK 不支持路线图像能力',
    [EvenHudImageErrorCode.CONTAINER_CREATE_FAILED]: '路线图像容器创建失败',
    [EvenHudImageErrorCode.INVALID_IMAGE_DATA]: '路线图像尺寸或格式无效',
    [EvenHudImageErrorCode.IMAGE_EXCEPTION]: 'G2 无法解析路线图像',
    [EvenHudImageErrorCode.IMAGE_SIZE_INVALID]: 'G2 拒绝了路线图像尺寸',
    [EvenHudImageErrorCode.IMAGE_TO_GRAY4_FAILED]: '路线图像灰度转换失败',
    [EvenHudImageErrorCode.SEND_FAILED]: '路线图像发送失败，继续使用文字 HUD',
    [EvenHudImageErrorCode.DESTROYED]: '路线图像适配器已销毁',
  };
  return messages[code] ?? messages[EvenHudImageErrorCode.SEND_FAILED];
}
