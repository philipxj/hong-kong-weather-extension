const APPROVED_HKO_ORIGINS = new Set([
  "https://data.weather.gov.hk",
  "https://www.weather.gov.hk",
  "https://www.hko.gov.hk"
]);

const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_RETRY_DELAYS_MS = [250, 750] as const;

export interface HkoRequestOptions {
  clearTimeoutImpl?: typeof clearTimeout;
  fetchImpl?: typeof fetch;
  headers?: Record<string, string>;
  retryDelaysMs?: readonly number[];
  setTimeoutImpl?: typeof setTimeout;
  timeoutMs?: number;
}

class HkoHttpError extends Error {
  constructor(readonly status: number) {
    super(`HKO request failed: ${status}`);
    this.name = "HkoHttpError";
  }
}

type HkoResponseOptions = HkoRequestOptions & {
  readResponse?: (response: Response) => Promise<unknown>;
};

export function fetchHko<T>(
  url: string,
  options: HkoRequestOptions & { readResponse: (response: Response) => Promise<T> }
): Promise<T>;
export function fetchHko(url: string, options?: HkoRequestOptions): Promise<Response>;
export async function fetchHko(url: string, options: HkoResponseOptions = {}): Promise<unknown> {
  validateHkoUrl(url);

  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetchHkoAttempt(url, options);
    } catch (error) {
      if (!isRetryable(error) || attempt >= retryDelaysMs.length) throw error;
      await wait(retryDelaysMs[attempt] ?? 0, options.setTimeoutImpl ?? setTimeout);
    }
  }
}

export function validateHkoUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`Untrusted HKO URL: ${url}`);
  }

  const isOcfStation =
    parsed.origin === "https://maps.weather.gov.hk" &&
    /^\/ocf\/dat\/[A-Z0-9_]+\.xml$/.test(parsed.pathname) &&
    !parsed.search;
  if (!APPROVED_HKO_ORIGINS.has(parsed.origin) && !isOcfStation) {
    throw new Error(`Untrusted HKO URL: ${url}`);
  }
  return parsed;
}

async function fetchHkoAttempt(url: string, options: HkoResponseOptions): Promise<unknown> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const setTimer = options.setTimeoutImpl ?? setTimeout;
  const clearTimer = options.clearTimeoutImpl ?? clearTimeout;
  const timer = setTimer(() => {
    controller.abort(new Error(`HKO request timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  try {
    const response = await (options.fetchImpl ?? fetch)(url, {
      cache: "no-store",
      ...(options.headers ? { headers: options.headers } : {}),
      signal: controller.signal
    });
    if (!response.ok) throw new HkoHttpError(response.status);
    return options.readResponse ? await options.readResponse(response) : response;
  } catch (error) {
    if (controller.signal.aborted) {
      throw controller.signal.reason instanceof Error
        ? controller.signal.reason
        : new Error(`HKO request timed out after ${timeoutMs}ms`);
    }
    throw error;
  } finally {
    clearTimer(timer);
  }
}

function isRetryable(error: unknown): boolean {
  if (error instanceof HkoHttpError) {
    return error.status === 429 || error.status >= 500;
  }
  return (
    error instanceof TypeError || (error instanceof Error && error.message.includes("timed out"))
  );
}

function wait(milliseconds: number, setTimer: typeof setTimeout): Promise<void> {
  if (milliseconds <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimer(resolve, milliseconds));
}
