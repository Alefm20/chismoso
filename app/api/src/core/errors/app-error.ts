// Error de la API con código estable. El filtro global lo serializa
// como { error: { code, message, details } }.
import { HttpException } from '@nestjs/common';

export class AppError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super({ code, message, details }, status);
  }
}

export const unauthenticated = (message = 'Sesión no válida o caducada') => new AppError(401, 'UNAUTHENTICATED', message);
export const forbidden = (code = 'FORBIDDEN', message = 'No tienes permiso para esta acción') => new AppError(403, code, message);
export const notFound = (message = 'No encontrado') => new AppError(404, 'NOT_FOUND', message);
export const conflict = (code: string, message: string) => new AppError(409, code, message);
export const unprocessable = (code: string, message: string, details?: unknown) => new AppError(422, code, message, details);
