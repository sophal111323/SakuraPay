import type { ApiResponseEnvelope } from '@sakurapay/shared';

const API_BASE_URL =
  process.env['NEXT_PUBLIC_API_BASE_URL'] ?? 'http://localhost:4000/api/v1';

export class GatewayApiClientError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly status: number,
  ) {
    super(message);
    this.name = 'GatewayApiClientError';
  }
}

export async function postGatewayJson<TResponse>(
  path: string,
  body: unknown,
  accessToken?: string,
): Promise<TResponse> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: JSON.stringify(body),
  });

  const payload = (await res.json()) as ApiResponseEnvelope<TResponse>;
  if (!res.ok || !payload.success) {
    const errMsg = !payload.success
      ? payload.error.message
      : 'Request failed';
    const errCode = !payload.success ? payload.error.code : 'HTTP_ERROR';
    throw new GatewayApiClientError(errMsg, errCode, res.status);
  }

  return payload.data;
}
