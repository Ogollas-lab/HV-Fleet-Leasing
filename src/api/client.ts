export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function resolveApiBase(): string {
  const raw = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.trim();
  if (!raw) return '/api';
  const stripped = raw.replace(/\/+$/, '');
  return stripped.endsWith('/api') ? stripped : `${stripped}/api`;
}

const API_BASE = resolveApiBase();

function getCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(new RegExp(`(^| )${name}=([^;]+)`));
  return match ? decodeURIComponent(match[2]) : null;
}

// Keep session and CSRF tokens strictly in JS memory (persistent cross-site sessions use HttpOnly Secure SameSite=None cookies)
let memorySessionToken: string | null = null;
let memoryCsrfToken: string | null = null;

export function getSessionToken(): string | null {
  return memorySessionToken;
}

export function setSessionToken(token: string | null): void {
  memorySessionToken = token;
  if (!token) {
    memoryCsrfToken = null;
  }
}

export function setCsrfToken(token: string | null): void {
  memoryCsrfToken = token;
}

type UnauthorizedHandler = () => void;
let onUnauthorized: UnauthorizedHandler | null = null;

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  onUnauthorized = handler;
}

export async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const method = (options.method || 'GET').toUpperCase();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };

  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const sessionToken = getSessionToken();
  if (sessionToken && !headers['Authorization']) {
    headers['Authorization'] = `Bearer ${sessionToken}`;
  }

  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = memoryCsrfToken || getCookie('hv_fleet_csrf');
    if (csrf) {
      headers['X-CSRF-Token'] = csrf;
    }
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...options,
      credentials: 'include',
      headers,
    });
  } catch {
    throw new ApiError(
      'Unable to reach the API server. Please check your connection or verify the backend service is awake.',
      0,
      'NETWORK_ERROR'
    );
  }

  if (res.status === 401) {
    if (path === '/auth/me') {
      setSessionToken(null);
    } else if (path !== '/auth/login') {
      setSessionToken(null);
      if (onUnauthorized) onUnauthorized();
    }
  }

  const contentType = res.headers.get('content-type') || '';
  const data = contentType.includes('application/json') ? await res.json().catch(() => ({})) : {};

  if (res.ok && data && typeof data === 'object' && typeof (data as { csrfToken?: unknown }).csrfToken === 'string') {
    memoryCsrfToken = (data as { csrfToken: string }).csrfToken;
  }

  if (!res.ok) {
    throw new ApiError(
      (data as { error?: string }).error || `Request failed (${res.status})`,
      res.status,
      (data as { code?: string }).code
    );
  }

  return data as T;
}

export async function downloadProtectedDocument(contractId: number, fallbackFilename: string): Promise<void> {
  const headers: Record<string, string> = {};
  const sessionToken = getSessionToken();
  if (sessionToken) {
    headers['Authorization'] = `Bearer ${sessionToken}`;
  }

  let res: Response;
  try {
    res = await fetch(`${API_BASE}/contracts/${contractId}/download`, {
      credentials: 'include',
      headers,
    });
  } catch {
    throw new ApiError('Unable to reach the document server.', 0, 'NETWORK_ERROR');
  }

  if (res.status === 401) {
    setSessionToken(null);
    if (onUnauthorized) onUnauthorized();
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Download denied or file missing.' }));
    throw new ApiError(err.error || 'Failed to download document.', res.status);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename || `contract-${contractId}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
