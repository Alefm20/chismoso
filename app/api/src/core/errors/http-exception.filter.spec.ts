// Formato uniforme de errores, sin quitar los campos que ya leen la web y el plugin.
import { ForbiddenException, NotFoundException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { AppError } from './app-error.js';
import { toErrorBody } from './http-exception.filter.js';

describe('toErrorBody', () => {
  it('serializa AppError con su código, mensaje y detalles', () => {
    expect(toErrorBody(new AppError(422, 'ROLE_TEMPLATE_READONLY', 'Plantilla', { id: 'r' }))).toEqual({
      status: 422,
      body: { statusCode: 422, message: 'Plantilla', error: { code: 'ROLE_TEMPLATE_READONLY', message: 'Plantilla', details: { id: 'r' } } },
    });
  });

  it('mapea las excepciones HTTP de Nest a 401, 403 y 404 con código', () => {
    expect(toErrorBody(new UnauthorizedException()).body.error.code).toBe('UNAUTHENTICATED');
    expect(toErrorBody(new ForbiddenException()).status).toBe(403);
    expect(toErrorBody(new NotFoundException('x')).body).toEqual({ statusCode: 404, message: 'x', error: { code: 'NOT_FOUND', message: 'x' } });
  });

  it('mapea el único duplicado de Prisma a 409', () => {
    const err = new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' });
    expect(toErrorBody(err)).toMatchObject({ status: 409, body: { error: { code: 'CONFLICT' } } });
  });

  it('conserva los campos propios de las excepciones anteriores (reason, fieldErrors, db)', () => {
    const kill = toErrorBody(new ForbiddenException({ statusCode: 403, reason: 'kill_switch', message: 'parada' }));
    expect(kill.body).toEqual({ statusCode: 403, reason: 'kill_switch', message: 'parada', error: { code: 'FORBIDDEN', message: 'parada' } });
    const down = toErrorBody(new ServiceUnavailableException({ status: 'error', db: 'down' }));
    expect(down).toMatchObject({ status: 503, body: { status: 'error', db: 'down', error: { code: 'INTERNAL_ERROR' } } });
  });

  it('un error desconocido es 500 y nunca devuelve su mensaje ni su traza', () => {
    const res = toErrorBody(new Error('boom'));
    expect(res).toEqual({ status: 500, body: { statusCode: 500, message: 'Error interno', error: { code: 'INTERNAL_ERROR', message: 'Error interno' } } });
  });
});
