/** Small fetch wrapper for the /api routes (client side). */
import type { ErrorResponse } from '../shared/api';

export type ApiOk<T> = { ok: true; status: number; data: T };
export type ApiErr = {
  ok: false;
  /** HTTP status, or 0 when the request never reached the server. */
  status: number;
  message: string;
  loggedOut: boolean;
};
export type ApiResult<T> = ApiOk<T> | ApiErr;

const isErrorResponse = (v: unknown): v is ErrorResponse =>
  typeof v === 'object' && v !== null && 'message' in v && typeof v.message === 'string';

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const request = async <T>(path: string, init: RequestInit): Promise<ApiResult<T>> => {
  let res: Response;
  let text: string;
  try {
    res = await fetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json' },
    });
    text = await res.text();
  } catch (err) {
    return {
      ok: false,
      status: 0,
      message: err instanceof Error ? err.message : String(err),
      loggedOut: false,
    };
  }
  if (!res.ok) {
    const body = parse(text);
    return {
      ok: false,
      status: res.status,
      message: isErrorResponse(body) ? body.message : `HTTP ${res.status}`,
      loggedOut: res.status === 401,
    };
  }
  try {
    const data: T = JSON.parse(text);
    return { ok: true, status: res.status, data };
  } catch {
    return { ok: false, status: res.status, message: 'Bad response from the station', loggedOut: false };
  }
};

export const apiGet = <T>(path: string): Promise<ApiResult<T>> => request<T>(path, { method: 'GET' });

export const apiPost = <T>(path: string, body: unknown = {}): Promise<ApiResult<T>> =>
  request<T>(path, { method: 'POST', body: JSON.stringify(body) });

/** Raw call for the debug panel: status line + pretty JSON (or text). */
export const apiRaw = async (path: string, method: 'GET' | 'POST', body: unknown = {}): Promise<string> => {
  try {
    const res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
    });
    const text = await res.text();
    const json = parse(text);
    return `${method} ${path} → HTTP ${res.status}\n${json === null ? text : JSON.stringify(json, null, 2)}`;
  } catch (err) {
    return `${method} ${path} → request failed: ${String(err)}`;
  }
};
