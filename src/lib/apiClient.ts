export interface SafeApiResponse<T = Record<string, unknown>> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
  errorCode?: string;
  isJson: boolean;
  rawSnippet?: string;
}

/**
 * Generates a unique idempotency / request ID to prevent accidental duplicate SMS or action submissions.
 */
export function generateRequestId(prefix = 'req'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

/**
 * Safely parses HTTP responses without ever throwing "Unexpected token '<'" or "Unexpected end of JSON input".
 * Always returns a structured response with a clear user-facing error message when the server or proxy fails.
 */
export async function safeFetchJson<T = Record<string, unknown>>(
  url: string,
  options?: RequestInit
): Promise<SafeApiResponse<T>> {
  try {
    const resp = await fetch(url, options);
    const contentType = (resp.headers.get('content-type') || '').toLowerCase();
    const rawText = await resp.text();
    const trimmed = rawText.trim();

    if (!trimmed) {
      if (resp.ok) {
        return {
          ok: true,
          status: resp.status,
          data: {} as T,
          error: null,
          isJson: false,
        };
      }
      return {
        ok: false,
        status: resp.status,
        data: null,
        error: `Server returned an empty response (HTTP ${resp.status}). Please retry or check server status.`,
        errorCode: `HTTP_${resp.status}_EMPTY`,
        isJson: false,
      };
    }

    const looksLikeHtml =
      trimmed.startsWith('<!doctype') ||
      trimmed.startsWith('<!DOCTYPE') ||
      trimmed.startsWith('<html') ||
      trimmed.startsWith('<HTML') ||
      contentType.includes('text/html');

    if (looksLikeHtml) {
      return {
        ok: false,
        status: resp.status,
        data: null,
        error: `The server returned an unexpected HTML page instead of JSON (HTTP ${resp.status}). The API route may be unavailable or the server is restarting.`,
        errorCode: 'NON_JSON_HTML_RESPONSE',
        isJson: false,
        rawSnippet: trimmed.slice(0, 180),
      };
    }

    try {
      const parsed = JSON.parse(trimmed) as T & {
        error?: string;
        message?: string;
        errorCode?: string;
      };
      if (!resp.ok) {
        const msg =
          (typeof parsed?.error === 'string' && parsed.error.trim()) ||
          (typeof parsed?.message === 'string' && parsed.message.trim()) ||
          `Request failed with HTTP ${resp.status}.`;
        return {
          ok: false,
          status: resp.status,
          data: parsed,
          error: msg,
          errorCode: typeof parsed?.errorCode === 'string' ? parsed.errorCode : `HTTP_${resp.status}`,
          isJson: true,
        };
      }
      return {
        ok: true,
        status: resp.status,
        data: parsed,
        error: null,
        isJson: true,
      };
    } catch {
      return {
        ok: false,
        status: resp.status,
        data: null,
        error: `The server returned a non-JSON response (HTTP ${resp.status}): ${trimmed.slice(0, 140)}`,
        errorCode: 'MALFORMED_JSON_RESPONSE',
        isJson: false,
        rawSnippet: trimmed.slice(0, 180),
      };
    }
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      status: 0,
      data: null,
      error: isAbort
        ? 'The request timed out while waiting for the server. Please check your connection and try again.'
        : err instanceof Error
          ? `Network error: ${err.message}`
          : 'Unable to reach the server. Please check your internet connection.',
      errorCode: isAbort ? 'REQUEST_TIMEOUT' : 'NETWORK_ERROR',
      isJson: false,
    };
  }
}
