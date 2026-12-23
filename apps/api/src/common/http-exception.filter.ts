import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ThrottlerException } from '@nestjs/throttler';
import { ApiErrorBody, ErrorCode } from '@fasorent/types';
import type { Request, Response } from 'express';
import { ApiError } from './api-error';

const STATUS_CODES: Partial<Record<number, ErrorCode>> = {
  400: ErrorCode.VALIDATION_FAILED,
  401: ErrorCode.UNAUTHENTICATED,
  403: ErrorCode.FORBIDDEN,
  404: ErrorCode.NOT_FOUND,
  409: ErrorCode.CONFLICT,
  429: ErrorCode.RATE_LIMITED,
};

/** Rend toutes les erreurs au format { error: { code, message, details?, requestId } } (§13.1). */
@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HTTP');

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const res = ctx.getResponse<Response>();
    const req = ctx.getRequest<Request & { id?: string }>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let body: ApiErrorBody['error'] = { code: ErrorCode.INTERNAL, message: 'Erreur interne' };

    if (exception instanceof ApiError) {
      status = exception.getStatus();
      body = { code: exception.code, message: exception.message, details: exception.details };
    } else if (exception instanceof ThrottlerException) {
      status = HttpStatus.TOO_MANY_REQUESTS;
      body = { code: ErrorCode.RATE_LIMITED, message: 'Trop de requêtes, réessayez plus tard' };
    } else if (exception instanceof HttpException) {
      status = exception.getStatus();
      const r = exception.getResponse();
      const message =
        typeof r === 'object' && r !== null && 'message' in r ? (r as { message: unknown }).message : r;
      const isList = Array.isArray(message);
      body = {
        code: STATUS_CODES[status] ?? ErrorCode.INTERNAL,
        message: isList ? 'Données invalides' : String(message),
        details: isList ? message : undefined,
      };
    } else {
      this.logger.error(exception instanceof Error ? exception.stack : String(exception), {
        requestId: req.id,
      });
    }

    if (body.details === undefined) delete body.details;
    res.status(status).json({ error: { ...body, requestId: req.id } } satisfies ApiErrorBody);
  }
}
