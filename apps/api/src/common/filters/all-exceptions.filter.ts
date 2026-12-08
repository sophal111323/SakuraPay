import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import type { ApiErrorEnvelope } from '@sakurapay/shared';
import type { Request, Response } from 'express';
import { redactCallbackPath } from '../logger/logger.config';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { id?: string }>();
    const requestId =
      typeof request.id === 'string'
        ? request.id
        : (response.getHeader('X-Request-Id') as string | undefined);

    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const rawResponse = exception.getResponse();

      if (
        typeof rawResponse === 'object' &&
        rawResponse !== null &&
        'success' in rawResponse &&
        (rawResponse as { success: unknown }).success === false
      ) {
        response.status(status).json(rawResponse);
        return;
      }

      let message = exception.message;
      let details: unknown;

      if (typeof rawResponse === 'object' && rawResponse !== null) {
        const record = rawResponse as Record<string, unknown>;
        if (Array.isArray(record['message'])) {
          message = 'Request validation failed';
          details = record['message'];
        } else if (typeof record['message'] === 'string') {
          message = record['message'];
        }
        if (record['details'] !== undefined) {
          details = record['details'];
        }
      }

      const payload: ApiErrorEnvelope = {
        success: false,
        error: {
          code: this.mapStatusToCode(status),
          message,
          ...(details !== undefined ? { details } : {}),
          ...(requestId ? { requestId } : {}),
        },
      };

      response.status(status).json(payload);
      return;
    }

    if (
      typeof exception === 'object' &&
      exception !== null &&
      ((exception as { statusCode?: unknown }).statusCode === 413 ||
        (exception as { type?: unknown }).type === 'entity.too.large')
    ) {
      response.status(HttpStatus.PAYLOAD_TOO_LARGE).json({
        success: false,
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request payload exceeds the maximum allowed size limit.',
          ...(requestId ? { requestId } : {}),
        },
      } satisfies ApiErrorEnvelope);
      return;
    }

    // Never expose internal exception messages, SQL details, or stack traces
    this.logger.error(
      {
        err: exception instanceof Error ? exception : String(exception),
        path: redactCallbackPath(request.url),
        method: request.method,
        requestId,
      },
      'Unhandled internal server exception',
    );

    const safePayload: ApiErrorEnvelope = {
      success: false,
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: 'An unexpected error occurred while processing the request.',
        ...(requestId ? { requestId } : {}),
      },
    };

    response.status(HttpStatus.INTERNAL_SERVER_ERROR).json(safePayload);
  }

  private mapStatusToCode(status: number): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'BAD_REQUEST';
      case HttpStatus.UNAUTHORIZED:
        return 'UNAUTHORIZED';
      case HttpStatus.FORBIDDEN:
        return 'FORBIDDEN';
      case HttpStatus.NOT_FOUND:
        return 'NOT_FOUND';
      case HttpStatus.CONFLICT:
        return 'CONFLICT';
      case HttpStatus.UNPROCESSABLE_ENTITY:
        return 'UNPROCESSABLE_ENTITY';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'RATE_LIMIT_EXCEEDED';
      case HttpStatus.SERVICE_UNAVAILABLE:
        return 'SERVICE_UNAVAILABLE';
      default:
        return `HTTP_${status}`;
    }
  }
}
