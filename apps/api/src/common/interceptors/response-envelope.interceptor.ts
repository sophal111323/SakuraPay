import {
  CallHandler,
  ExecutionContext,
  Injectable,
  NestInterceptor,
} from '@nestjs/common';
import type { ApiSuccessEnvelope } from '@sakurapay/shared';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

@Injectable()
export class ResponseEnvelopeInterceptor<T>
  implements NestInterceptor<T, ApiSuccessEnvelope<T> | T>
{
  intercept(
    context: ExecutionContext,
    next: CallHandler<T>,
  ): Observable<ApiSuccessEnvelope<T> | T> {
    const res = context
      .switchToHttp()
      .getResponse<{
        getHeader?: (name: string) => unknown;
        headersSent?: boolean;
      }>();
    const contentType = String(res?.getHeader?.('Content-Type') ?? '');
    if (contentType.includes('text/event-stream') || res?.headersSent) {
      return next.handle();
    }

    return next.handle().pipe(
      map((data) => {
        if (
          typeof data === 'object' &&
          data !== null &&
          'success' in data &&
          typeof (data as { success: unknown }).success === 'boolean'
        ) {
          return data;
        }
        return {
          success: true as const,
          data,
        };
      }),
    );
  }
}
