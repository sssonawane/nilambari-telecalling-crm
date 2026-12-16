let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void) {
  onUnauthorized = fn;
}

export class ApiError extends Error {
  status: number;
  code: string;
  extra: Record<string, any>;
  constructor(status: number, code: string, message: string, extra: Record<string, any> = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

async function raw(path: string, init: RequestInit): Promise<Response> {
  return fetch(`/api${path}`, { credentials: 'include', ...init });
}

export async function api<T = any>(path: string, opts: { method?: string; body?: any } = {}): Promise<T> {
  const init: RequestInit = {
    method: opts.method || 'GET',
    headers: opts.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  };
  let res = await raw(path, init);
  const skipRefresh = path.startsWith('/auth/login') || path.startsWith('/auth/refresh') || path.startsWith('/auth/register') || path.startsWith('/auth/set-password');
  if (res.status === 401 && !skipRefresh) {
    const r = await raw('/auth/refresh', { method: 'POST' });
    if (r.ok) {
      res = await raw(path, init);
    } else {
      onUnauthorized?.();
    }
  }
  let data: any = null;
  const text = await res.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { message: text };
    }
  }
  if (!res.ok) {
    const code = data?.error || 'ERROR';
    if (res.status === 401 || code === 'ACCOUNT_BLOCKED') onUnauthorized?.();
    throw new ApiError(res.status, code, data?.message || `Request failed (${res.status})`, data || {});
  }
  return data as T;
}

export const get = <T = any>(path: string) => api<T>(path);
export const post = <T = any>(path: string, body?: any) => api<T>(path, { method: 'POST', body: body ?? {} });
export const put = <T = any>(path: string, body?: any) => api<T>(path, { method: 'PUT', body: body ?? {} });
export const del = <T = any>(path: string) => api<T>(path, { method: 'DELETE' });

export async function downloadFile(path: string, filename: string): Promise<void> {
  const res = await raw(path, {});
  if (res.status === 401) {
    const r = await raw('/auth/refresh', { method: 'POST' });
    if (!r.ok) {
      onUnauthorized?.();
      throw new ApiError(401, 'UNAUTHORIZED', 'Session expired');
    }
    const retry = await raw(path, {});
    if (!retry.ok) throw new ApiError(retry.status, 'DOWNLOAD_FAILED', 'Download failed');
    return saveBlob(await retry.blob(), filename);
  }
  if (!res.ok) throw new ApiError(res.status, 'DOWNLOAD_FAILED', 'Download failed');
  return saveBlob(await res.blob(), filename);
}

function saveBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function openBlobInNewTab(path: string): Promise<void> {
  const res = await raw(path, {});
  if (res.status === 401) {
    const r = await raw('/auth/refresh', { method: 'POST' });
    if (r.ok) {
      const retry = await raw(path, {});
      if (retry.ok) return openBlob(await retry.blob());
    }
    onUnauthorized?.();
    throw new ApiError(401, 'UNAUTHORIZED', 'Session expired');
  }
  if (!res.ok) throw new ApiError(res.status, 'OPEN_FAILED', 'Could not open file');
  return openBlob(await res.blob());
}

function openBlob(blob: Blob) {
  const url = URL.createObjectURL(blob);
  window.open(url, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function uploadDocument(path: string, file: File, fields: Record<string, string> = {}): Promise<any> {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append('document', file);
  let res = await raw(path, { method: 'POST', body: fd });
  if (res.status === 401) {
    const r = await raw('/auth/refresh', { method: 'POST' });
    if (r.ok) res = await raw(path, { method: 'POST', body: fd });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || 'ERROR', data.message || 'Upload failed', data);
  return data;
}

export async function uploadPhoto(path: string, file: File): Promise<any> {
  const fd = new FormData();
  fd.append('photo', file);
  let res = await raw(path, { method: 'POST', body: fd });
  if (res.status === 401) {
    const r = await raw('/auth/refresh', { method: 'POST' });
    if (r.ok) res = await raw(path, { method: 'POST', body: fd });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, data.error || 'ERROR', data.message || 'Upload failed');
  return data;
}
