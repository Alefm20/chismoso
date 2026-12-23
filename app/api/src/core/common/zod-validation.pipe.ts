import { BadRequestException, PipeTransform } from '@nestjs/common';
import type { ZodType } from 'zod';
import { unprocessable } from '../errors/app-error.js';

// Sin paquete adaptador: zod ya es dependencia (DEC-027), esto evita sumar
// class-validator/class-transformer solo para esto.
export class ZodValidationPipe implements PipeTransform {
  constructor(private readonly schema: ZodType) {}

  transform(value: unknown) {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      throw new BadRequestException(result.error.flatten());
    }
    return result.data;
  }
}

/** Como ZodValidationPipe, con 422 VALIDATION_ERROR: el de las rutas nuevas. */
export class AppZodPipe implements PipeTransform {
  constructor(private readonly schema: ZodType) {}

  transform(value: unknown) {
    const result = this.schema.safeParse(value);
    if (!result.success) throw unprocessable('VALIDATION_ERROR', 'Datos no válidos', result.error.flatten());
    return result.data;
  }
}
