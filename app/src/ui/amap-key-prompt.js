export function requestAndStoreAmapKey(keyProvider, promptImpl = globalThis.prompt) {
  if (keyProvider.hasKey()) return true;
  if (typeof promptImpl !== 'function') return false;

  const enteredKey = promptImpl('未配置高德 Web 服务 Key。请输入 Key；它只保存在本机，不会写入源码。');
  if (!enteredKey?.trim()) return false;

  keyProvider.saveLocalKey(enteredKey);
  return true;
}
