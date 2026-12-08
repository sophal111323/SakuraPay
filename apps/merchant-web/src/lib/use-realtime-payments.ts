'use client';

import * as React from 'react';
import {
  API_BASE_URL,
  getStoredMerchantTokens,
  tryRefreshMerchantToken,
} from './merchant-client';

export interface RealtimePaymentEventPayload {
  readonly paymentId: string;
  readonly publicPaymentId?: string;
  readonly merchantId: string;
  readonly status?: string;
  readonly verificationStatus?: string;
  readonly monitoringStatus?: string;
  readonly timestamp: string;
}

export function useMerchantRealtimeEvents(
  onUpdate?: (event: RealtimePaymentEventPayload) => void,
): { readonly connected: boolean } {
  const [connected, setConnected] = React.useState(false);
  const callbackRef = React.useRef(onUpdate);
  callbackRef.current = onUpdate;

  React.useEffect(() => {
    if (!getStoredMerchantTokens().accessToken) {
      setConnected(false);
      return;
    }

    let cancelled = false;
    let activeController: AbortController | null = null;
    let reconnectTimer: number | null = null;

    const connect = async () => {
      if (cancelled) return;
      let { accessToken } = getStoredMerchantTokens();
      if (!accessToken) {
        setConnected(false);
        return;
      }
      activeController = new AbortController();
      try {
        let res = await fetch(`${API_BASE_URL}/payments/events/stream`, {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: activeController.signal,
          cache: 'no-store',
        });

        if (res.status === 401 && !cancelled) {
          const refreshed = await tryRefreshMerchantToken();
          if (refreshed) {
            accessToken = refreshed;
            res = await fetch(`${API_BASE_URL}/payments/events/stream`, {
              headers: { Authorization: `Bearer ${accessToken}` },
              signal: activeController.signal,
              cache: 'no-store',
            });
          } else {
            setConnected(false);
            return;
          }
        }

        if (!res.ok || !res.body) {
          setConnected(false);
          if (!cancelled) {
            reconnectTimer = window.setTimeout(connect, 4000);
          }
          return;
        }

        setConnected(true);
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!cancelled) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            if (!frame.includes('event: payment_update')) continue;
            const dataLine = frame
              .split('\n')
              .find((line) => line.startsWith('data:'));
            if (!dataLine) continue;
            try {
              const payload = JSON.parse(
                dataLine.slice(5).trim(),
              ) as RealtimePaymentEventPayload;
              callbackRef.current?.(payload);
            } catch {
              // Ignore malformed SSE payload
            }
          }
        }
      } catch {
        // Reconnect below unless cancelled
      } finally {
        setConnected(false);
        if (!cancelled) {
          reconnectTimer = window.setTimeout(connect, 3000);
        }
      }
    };

    void connect();

    return () => {
      cancelled = true;
      activeController?.abort();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
    };
  }, []);

  return { connected };
}
