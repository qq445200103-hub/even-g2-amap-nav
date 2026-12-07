import { AmapConfigurationError } from './errors.js';

export const AMAP_KEY_STORAGE_KEY = 'even-g2-amap-web-service-key';

export class KeyProvider {
  constructor({ envKey = '', storage = globalThis.localStorage, storageKey = AMAP_KEY_STORAGE_KEY } = {}) {
    this.envKey = normalizeKey(envKey);
    this.storage = storage;
    this.storageKey = storageKey;
  }

  getKey() {
    const storedKey = normalizeKey(this.storage?.getItem?.(this.storageKey));
    if (storedKey) return storedKey;

    if (this.envKey) return this.envKey;

    throw new AmapConfigurationError();
  }

  hasKey() {
    try {
      return Boolean(this.getKey());
    } catch {
      return false;
    }
  }

  saveLocalKey(key) {
    const normalized = normalizeKey(key);
    if (!normalized) throw new AmapConfigurationError('请输入有效的高德 Web 服务 Key');
    if (!this.storage?.setItem) throw new AmapConfigurationError('当前环境无法在本机保存高德 Key');

    this.storage.setItem(this.storageKey, normalized);
  }

  clearLocalKey() {
    this.storage?.removeItem?.(this.storageKey);
  }

  getSource() {
    if (normalizeKey(this.storage?.getItem?.(this.storageKey))) return 'local';
    if (this.envKey) return 'environment';
    return 'missing';
  }
}

function normalizeKey(value) {
  return typeof value === 'string' ? value.trim() : '';
}
