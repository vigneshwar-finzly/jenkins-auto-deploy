export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

// All requests go to the local portal server, never to Jenkins directly.
export async function api<T>(path: string, init?: { method?: 'GET' | 'POST'; body?: unknown; signal?: AbortSignal }): Promise<T> {
  const post = init?.method === 'POST';
  let res: Response;
  try {
    res = await fetch(path, {
      method: init?.method ?? 'GET',
      signal: init?.signal,
      // The server insists on a JSON content type for every POST (it forces a CORS preflight for other sites).
      headers: post ? { 'Content-Type': 'application/json' } : undefined,
      body: post ? JSON.stringify(init?.body ?? {}) : undefined,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError('Cannot reach the portal server. Is it still running?', 0);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((body as { error?: string }).error || `HTTP ${res.status}`, res.status);
  return body as T;
}

export const post = <T>(path: string, body?: unknown) => api<T>(path, { method: 'POST', body });
export const enc = encodeURIComponent;
