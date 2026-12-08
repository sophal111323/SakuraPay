import type { ApiResponseEnvelope } from '@sakurapay/shared';

export const ADMIN_API_BASE_URL =
  process.env['NEXT_PUBLIC_API_BASE_URL'] ?? 'http://localhost:4000/api/v1';

const ADMIN_ACCESS_KEY = 'sp_admin_access_token';
const ADMIN_REFRESH_KEY = 'sp_admin_refresh_token';

export function getStoredAdminTokens(): {
  accessToken: string | null;
  refreshToken: string | null;
} {
  if (typeof window === 'undefined') {
    return { accessToken: null, refreshToken: null };
  }
  return {
    accessToken: sessionStorage.getItem(ADMIN_ACCESS_KEY),
    refreshToken: sessionStorage.getItem(ADMIN_REFRESH_KEY),
  };
}

export function saveAdminTokens(tokens: {
  accessToken: string;
  refreshToken?: string;
}): void {
  if (typeof window === 'undefined') return;
  sessionStorage.setItem(ADMIN_ACCESS_KEY, tokens.accessToken);
  if (tokens.refreshToken) {
    sessionStorage.setItem(ADMIN_REFRESH_KEY, tokens.refreshToken);
  }
}

export function clearAdminTokens(): void {
  if (typeof window === 'undefined') return;
  sessionStorage.removeItem(ADMIN_ACCESS_KEY);
  sessionStorage.removeItem(ADMIN_REFRESH_KEY);
}

async function tryRefreshAdminToken(): Promise<string | null> {
  const { refreshToken } = getStoredAdminTokens();
  if (!refreshToken) return null;

  try {
    const res = await fetch(`${ADMIN_API_BASE_URL}/admin/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    const body = (await res.json()) as ApiResponseEnvelope<{
      accessToken: string;
      refreshToken: string;
    }>;
    if (!res.ok || !body.success) {
      clearAdminTokens();
      return null;
    }
    saveAdminTokens(body.data);
    return body.data.accessToken;
  } catch {
    return null;
  }
}

export async function adminApiFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  let { accessToken } = getStoredAdminTokens();

  const doRequest = (token: string | null) =>
    fetch(`${ADMIN_API_BASE_URL}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers ?? {}),
      },
      cache: 'no-store',
    });

  let res = await doRequest(accessToken);
  if (res.status === 401) {
    const refreshed = await tryRefreshAdminToken();
    if (refreshed) {
      accessToken = refreshed;
      res = await doRequest(accessToken);
    }
  }

  const payload = (await res.json()) as ApiResponseEnvelope<T>;
  if (!res.ok || !payload.success) {
    const msg = !payload.success ? payload.error.message : 'Admin API error';
    throw new Error(msg);
  }
  return payload.data;
}
