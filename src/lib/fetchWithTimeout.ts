// React Native's fetch never gives up by itself, so an unreachable server would leave a spinner forever.
export const REQUEST_TIMEOUT_MS = 15_000;
export const UPLOAD_TIMEOUT_MS = 60_000;

export const fetchWithTimeout: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : 'url' in input ? input.url : input.href;
  const method = init?.method?.toUpperCase();
  // Only sending a file is allowed to be slow. Signing URLs uses the same path prefix.
  const upload =
    (method === 'POST' || method === 'PUT') &&
    url.includes('/storage/v1/object/') &&
    !url.includes('/storage/v1/object/sign/');

  const controller = new AbortController();
  const abort = () => controller.abort();
  const outer = init?.signal;
  if (outer?.aborted) abort();
  outer?.addEventListener('abort', abort);
  const timer = setTimeout(abort, upload ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', abort);
  }
};
