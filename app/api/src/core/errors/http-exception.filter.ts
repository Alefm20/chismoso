// Filtro global de errores: { statusCode, message, error: { code, message,
// details? } }. Conserva los campos propios de las excepciones que ya leen la web
// y el plugin (message, reason, fieldErrors…). Los 500 no devuelven detalles.
import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';
import { Prisma } from '../../generated/prisma/client.js';
import { AppError } from './app-error.js';

export type ErrorBody = { error: { code: string; message: string; details?: unknown }; [field: string]: unknown };

const CODE_BY_STATUS: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  405: 'METHOD_NOT_ALLOWED',
  409: 'CONFLICT',
  413: 'PAYLOAD_TOO_LARGE',
  422: 'VALIDATION_ERROR',
  429: 'TOO_MANY_REQUESTS',
};

const reply = (status: number, code: string, message: string, details?: unknown) => ({
  status,
  body: { statusCode: status, message, error: { code, message, ...(details === undefined ? {} : { details }) } } as ErrorBody,
});

export function toErrorBody(exception: unknown): { status: number; body: ErrorBody } {
  if (exception instanceof AppError) return reply(exception.getStatus(), exception.code, exception.message, exception.details);
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const res = exception.getResponse();
    const own = typeof res === 'object' && res !== null ? (res as Record<string, unknown>) : { statusCode: status, message: res };
    const message = Array.isArray(own.message) ? own.message.map(String).join(', ') : typeof own.message === 'string' ? own.message : exception.message;
    return { status, body: { ...own, error: { code: CODE_BY_STATUS[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'ERROR'), message } } };
  }
  if (exception instanceof Prisma.PrismaClientKnownRequestError) {
    if (exception.code === 'P2002') return reply(409, 'CONFLICT', 'Ya existe un registro con esos datos');
    if (exception.code === 'P2025') return reply(404, 'NOT_FOUND', 'No encontrado');
    if (exception.code === 'P2003') return reply(409, 'CONFLICT', 'El registro está en uso');
  }
  // Errores del lector del cuerpo (http-errors): 4xx con `expose`.
  const http = exception as { statusCode?: unknown; expose?: unknown } | null;
  if (http?.expose === true && typeof http.statusCode === 'number' && http.statusCode >= 400 && http.statusCode < 500) {
    return reply(http.statusCode, CODE_BY_STATUS[http.statusCode] ?? 'ERROR', 'Petición no válida');
  }
  return reply(500, 'INTERNAL_ERROR', 'Error interno');
}

@Catch()
export class HttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger('HttpExceptionFilter');

  catch(exception: unknown, host: ArgumentsHost) {
    const { status, body } = toErrorBody(exception);
    if (status >= 500 && !(exception instanceof HttpException)) this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    const res = host.switchToHttp().getResponse<Response>();
    // Un SSE ya empezado no admite otra respuesta.
    if (res.headersSent) res.end();
    else res.status(status).json(body);
  }
}
