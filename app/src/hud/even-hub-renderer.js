import {
  ImageContainerProperty,
  ImageRawDataUpdateResult,
  RebuildPageContainer,
  TextContainerProperty,
} from '@evenrealities/even_hub_sdk';

import { createArrowBitmapBase64 } from './arrow-bitmap.js';
import { EvenHudImageAdapter } from './even-hud-image-adapter.js';

const ARROW_CONTAINER = Object.freeze({ id: 2101, name: 'nav-arrow' });
const ROUTE_IMAGE_LAYOUT = Object.freeze({
  distance: Object.freeze({ id: 2102, name: 'nav-distance', x: 304, y: 12, width: 252, height: 58 }),
  current: Object.freeze({ id: 2103, name: 'nav-current', x: 304, y: 82, width: 252, height: 74 }),
  next: Object.freeze({ id: 2104, name: 'nav-next', x: 304, y: 186, width: 252, height: 52 }),
});
const TEXT_ONLY_LAYOUT = Object.freeze({
  distance: Object.freeze({ id: 2102, name: 'nav-distance', x: 100, y: 16, width: 430, height: 72 }),
  current: Object.freeze({ id: 2103, name: 'nav-current', x: 20, y: 105, width: 536, height: 54 }),
  next: Object.freeze({ id: 2104, name: 'nav-next', x: 20, y: 178, width: 536, height: 54 }),
});

function textObject(layout, content) {
  return new TextContainerProperty({
    xPosition: layout.x,
    yPosition: layout.y,
    width: layout.width,
    height: layout.height,
    borderWidth: 0,
    borderColor: 0,
    borderRadius: 0,
    paddingLength: 0,
    containerID: layout.id,
    containerName: layout.name,
    isEventCapture: 0,
    content,
  });
}

function textObjects(model, layout) {
  return [
    textObject(layout.distance, model.distanceText),
    textObject(layout.current, model.currentText),
    textObject(layout.next, model.nextText),
  ];
}

export class EvenHubHudRenderer {
  /** @param {{bridge?:object,bitmapFactory?:(arrowKey:string)=>string}} [options] */
  constructor({ bridge, bitmapFactory = createArrowBitmapBase64 } = {}) {
    this.bridge = bridge;
    this.bitmapFactory = bitmapFactory;
    this.active = false;
    this.lastModel = null;
    this.routeImageActive = false;
    /** @type {Promise<unknown>} */
    this.queue = Promise.resolve();
  }

  /** @param {{enabled?:boolean,connected?:boolean}} [options] */
  createImageAdapter({ enabled = false, connected = false } = {}) {
    return new EvenHudImageAdapter({
      bridge: this.bridge,
      enabled,
      connected,
      rebuildWithImage: (model, imageContainer) => this.enterWithRouteImage(model, imageContainer),
      rebuildTextOnly: () => this.rebuildTextOnly(),
    });
  }

  enter(model) {
    return this.#enqueue(() => this.#rebuildTextOnly(model, { sendArrow: true }));
  }

  enterWithRouteImage(model, imageContainer) {
    return this.#enqueue(async () => {
      if (!this.bridge) return false;
      if (!(imageContainer instanceof ImageContainerProperty)) {
        throw new TypeError('路线图像容器必须使用锁定 SDK 的 ImageContainerProperty');
      }
      const result = await this.bridge.rebuildPageContainer(new RebuildPageContainer({
        containerTotalNum: 4,
        textObject: textObjects(model, ROUTE_IMAGE_LAYOUT),
        imageObject: [imageContainer],
      }));
      if (result !== true) return false;
      this.active = true;
      this.routeImageActive = true;
      this.lastModel = model;
      return true;
    });
  }

  rebuildTextOnly() {
    return this.#enqueue(() => this.#rebuildTextOnly(this.lastModel, { sendArrow: true }));
  }

  update(model) {
    return this.#enqueue(async () => {
      if (!this.bridge || !this.active) return false;
      if (this.lastModel?.signature === model.signature) return false;

      if (!this.routeImageActive && this.lastModel?.arrowKey !== model.arrowKey) {
        await this.#updateArrow(model.arrowKey);
      }
      const layout = this.routeImageActive ? ROUTE_IMAGE_LAYOUT : TEXT_ONLY_LAYOUT;
      const previous = this.lastModel;
      for (const [modelKey, layoutKey] of [
        ['distanceText', 'distance'],
        ['currentText', 'current'],
        ['nextText', 'next'],
      ]) {
        if (previous?.[modelKey] === model[modelKey]) continue;
        const container = layout[layoutKey];
        await this.bridge.textContainerUpgrade({
          containerID: container.id,
          containerName: container.name,
          contentOffset: 0,
          contentLength: 60,
          content: model[modelKey],
        });
      }
      this.lastModel = model;
      return true;
    });
  }

  leave() {
    this.active = false;
    this.routeImageActive = false;
    this.lastModel = null;
  }

  async #rebuildTextOnly(model, { sendArrow = false } = {}) {
    if (!this.bridge || !model) return false;
    const result = await this.bridge.rebuildPageContainer(new RebuildPageContainer({
      containerTotalNum: 4,
      textObject: textObjects(model, TEXT_ONLY_LAYOUT),
      imageObject: [new ImageContainerProperty({
        xPosition: 20,
        yPosition: 18,
        width: 64,
        height: 64,
        containerID: ARROW_CONTAINER.id,
        containerName: ARROW_CONTAINER.name,
      })],
    }));
    if (result !== true) return false;
    this.active = true;
    this.routeImageActive = false;
    this.lastModel = model;
    if (sendArrow) await this.#updateArrow(model.arrowKey);
    return true;
  }

  async #updateArrow(arrowKey) {
    const imageData = this.bitmapFactory(arrowKey);
    if (!imageData) return false;
    const result = await this.bridge.updateImageRawData({
      containerID: ARROW_CONTAINER.id,
      containerName: ARROW_CONTAINER.name,
      imageData,
    });
    return ImageRawDataUpdateResult.isSuccess(ImageRawDataUpdateResult.normalize(result));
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
