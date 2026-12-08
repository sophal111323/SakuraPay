import type { ApiResponseEnvelope } from '@sakurapay/shared';

export const API_BASE_URL =
  process.env['NEXT_PUBLIC_API_BASE_URL'] ?? 'http://localhost:4000/api/v1';

const ACCESS_TOKEN_KEY = 'sp_merchant_access_token';
const REFRESH_TOKEN_KEY = 'sp_merchant_refresh_token';
const ENV_STORAGE_KEY = 'sp_merchant_env';

export function getStoredMerchantTokens(): {
  accessToken: string | null;
  refreshToken: string | null;
} {
  if (typeof window === 'undefined') {
    return { accessToken: null, refreshToken: null };
  }
  return {
    accessToken: sessionStorage.getItem(ACCESS_TOKEN_KEY),
    refreshToken: sessionStorage.getItem(REFRESH_TOKEN_KEY),
  };
}

export function saveMerchantTokens(tokens: {
  accessToken: string;
  refreshToken?: string;
}): void {
  if (typeof window === 'undefined') return;
  sessionStorage.setItem(ACCESS_TOKEN_KEY, tokens.accessToken);
  if (tokens.refreshToken) {
    sessionStorage.setItem(REFRESH_TOKEN_KEY, tokens.refreshToken);
  }
}

export function clearMerchantTokens(): void {
  if (typeof window === 'undefined') return;
  sessionStorage.removeItem(ACCESS_TOKEN_KEY);
  sessionStorage.removeItem(REFRESH_TOKEN_KEY);
}

export function getStoredGatewayEnv(): 'LIVE' | 'TEST' {
  if (typeof window === 'undefined') return 'TEST';
  const stored = sessionStorage.getItem(ENV_STORAGE_KEY);
  return stored === 'LIVE' ? 'LIVE' : 'TEST';
}

export function setStoredGatewayEnv(env: 'LIVE' | 'TEST'): void {
  if (typeof window === 'undefined') return;
  sessionStorage.setItem(ENV_STORAGE_KEY, env);
}

export async function tryRefreshMerchantToken(): Promise<string | null> {
  const { refreshToken } = getStoredMerchantTokens();
  if (!refreshToken) return null;

  try {
    const res = await fetch(`${API_BASE_URL}/auth/merchant/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refreshToken }),
    });
    const body = (await res.json()) as ApiResponseEnvelope<{
      accessToken: string;
      refreshToken: string;
    }>;
    if (!res.ok || !body.success) {
      clearMerchantTokens();
      return null;
    }
    saveMerchantTokens(body.data);
    return body.data.accessToken;
  } catch {
    return null;
  }
}

export async function merchantApiFetch<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  let { accessToken } = getStoredMerchantTokens();

  const doRequest = async (token: string | null) =>
    fetch(`${API_BASE_URL}${path}`, {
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
    const refreshed = await tryRefreshMerchantToken();
    if (refreshed) {
      accessToken = refreshed;
      res = await doRequest(accessToken);
    }
  }

  const payload = (await res.json()) as ApiResponseEnvelope<T>;
  if (!res.ok || !payload.success) {
    const errMsg = !payload.success ? payload.error.message : 'Request failed';
    const error = new Error(errMsg) as Error & {
      status?: number;
      code?: string;
    };
    error.status = res.status;
    error.code = !payload.success ? payload.error.code : 'HTTP_ERROR';
    throw error;
  }

  return payload.data;
}
