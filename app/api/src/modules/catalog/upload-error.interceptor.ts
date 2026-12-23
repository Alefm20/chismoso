import { BadRequestException, CallHandler, ExecutionContext, Injectable, NestInterceptor, PayloadTooLargeException } from '@nestjs/common';
import { catchError, type Observable, throwError } from 'rxjs';
import { AppError, unprocessable } from '../../core/errors/app-error.js';

/** Errores de la subida en español y con código. Va ANTES de FileInterceptor, que los da en inglés. */
@Injectable()
export class UploadErrorInterceptor implements NestInterceptor {
  intercept(_: ExecutionContext, next: CallHandler): Observable<unknown> {
    return next.handle().pipe(
      catchError((err: unknown) =>
        throwError(() => {
          if (err instanceof PayloadTooLargeException) return new AppError(413, 'PAYLOAD_TOO_LARGE', 'El archivo supera 5 MB');
          if (err instanceof BadRequestException) return unprocessable('IMPORT_FILE_REQUIRED', 'Adjunta un solo archivo .xlsx en el campo «file»');
          return err;
        }),
      ),
    );
  }
}
