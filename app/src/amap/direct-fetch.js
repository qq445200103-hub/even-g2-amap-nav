export class DirectFetchInterruption extends Error {
  constructor(reason) {
    super(reason === 'timeout' ? '请求超时' : '请求已取消');
    this.name = 'DirectFetchInterruption';
    this.reason = reason;
  }
}

// Keep the transport call identical to MoonWalker's proven WebView path:
// fetch(url). Timeout and cancellation are handled around the promise so no
// RequestInit/AbortSignal object crosses the Even Hub network boundary.
export function startDirectFetch(fetchImpl, url, { timeoutMs = 0, signal } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('需要 fetch 实现');

  let interrupted = false;
  let rejectInterruption;
  let timeoutId = null;

  const interruption = new Promise((_resolve, reject) => {
    rejectInterruption = reject;
  });

  const interrupt = reason => {
    if (interrupted) return false;
    interrupted = true;
    rejectInterruption(new DirectFetchInterruption(reason));
    return true;
  };

  const abortFromCaller = () => interrupt('cancelled');
  if (signal?.aborted) abortFromCaller();
  else signal?.addEventListener?.('abort', abortFromCaller, { once: true });

  if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
    timeoutId = setTimeout(() => interrupt('timeout'), timeoutMs);
  }

  let request;
  try {
    if (interrupted) throw new DirectFetchInterruption('cancelled');
    request = Promise.resolve(fetchImpl(url));
  } catch (error) {
    request = Promise.reject(error);
  }

  const promise = Promise.race([request, interruption]).finally(() => {
    if (timeoutId !== null) clearTimeout(timeoutId);
    signal?.removeEventListener?.('abort', abortFromCaller);
  });

  return {
    promise,
    cancel: () => interrupt('cancelled'),
  };
}

export function isDirectFetchInterruption(error) {
  return error instanceof DirectFetchInterruption;
}
