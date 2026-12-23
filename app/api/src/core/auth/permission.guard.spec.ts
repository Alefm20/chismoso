// PermissionGuard: 403 sin permiso, denegar por defecto.
import { Reflector } from '@nestjs/core';
import type { ExecutionContext } from '@nestjs/common';
import { AppError } from '../errors/app-error.js';
import { PROVISIONAL_OWNER, REQUIRED_PERMISSION, SESSION_ONLY, WEB_ONLY } from './decorators.js';
import { PermissionGuard } from './permission.guard.js';
import { IS_PUBLIC } from './public.decorator.js';

function contextFor(meta: Record<string, unknown>, ctx: unknown): ExecutionContext {
  const handler = () => undefined;
  for (const [k, v] of Object.entries(meta)) Reflect.defineMetadata(k, v, handler);
  return {
    getHandler: () => handler,
    getClass: () => Object,
    switchToHttp: () => ({ getRequest: () => ({ ctx, client: 'web' }) }),
  } as unknown as ExecutionContext;
}

const ctxWith = (perms: string[], tenantId: string | null = 't-1') => ({ userId: 'u', tenantId, roleId: 'r', permissions: new Set(perms), ip: null });

describe('PermissionGuard', () => {
  const guard = new PermissionGuard(new Reflector());

  it('pasa con el permiso del rol en la empresa activa', () => {
    expect(guard.canActivate(contextFor({ [REQUIRED_PERMISSION]: 'usuarios.ver' }, ctxWith(['usuarios.ver'])))).toBe(true);
  });

  it('REQ-097: 403 sin el permiso o sin empresa activa', () => {
    const run = (c: ExecutionContext) => {
      try {
        guard.canActivate(c);
        return null;
      } catch (e) {
        return (e as AppError).getStatus();
      }
    };
    expect(run(contextFor({ [REQUIRED_PERMISSION]: 'usuarios.ver' }, ctxWith(['roles.ver'])))).toBe(403);
    expect(run(contextFor({ [REQUIRED_PERMISSION]: 'usuarios.ver' }, ctxWith(['usuarios.ver'], null)))).toBe(403);
  });

  it('deniega por defecto una ruta sin declaración; @SessionOnly y @Public pasan', () => {
    expect(() => guard.canActivate(contextFor({}, ctxWith([])))).toThrow(AppError);
    expect(guard.canActivate(contextFor({ [SESSION_ONLY]: true }, ctxWith([])))).toBe(true);
    expect(guard.canActivate(contextFor({ [IS_PUBLIC]: true }, undefined))).toBe(true);
  });

  it('el permiso provisional lo cumple solo el Dueño de la empresa principal, y lo declarado en el método manda', () => {
    const provisional = (ownerOfPrincipal: boolean) => contextFor({ [PROVISIONAL_OWNER]: true }, { ...ctxWith([]), ownerOfPrincipal });
    expect(guard.canActivate(provisional(true))).toBe(true);
    expect(() => guard.canActivate(provisional(false))).toThrow(AppError);
    const both = contextFor({ [PROVISIONAL_OWNER]: true, [REQUIRED_PERMISSION]: 'usuarios.ver' }, { ...ctxWith([]), ownerOfPrincipal: true });
    expect(() => guard.canActivate(both)).toThrow(AppError);
  });

  it('@WebOnly rechaza al plugin también en rutas públicas', () => {
    const c = contextFor({ [IS_PUBLIC]: true, [WEB_ONLY]: true }, undefined);
    c.switchToHttp = () => ({ getRequest: () => ({ client: 'plugin' }) }) as never;
    expect(() => guard.canActivate(c)).toThrow(AppError);
  });
});
