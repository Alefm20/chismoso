// Último guard: decide con lo que declara la ruta. Denegar por defecto: una ruta
// sin declaración de acceso responde 403.
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { CtxRequest } from '../context/request-context.js';
import { forbidden } from '../errors/app-error.js';
import { PROVISIONAL_OWNER, REQUIRED_PERMISSION, SESSION_ONLY, WEB_ONLY } from './decorators.js';
import { IS_PUBLIC } from './public.decorator.js';

@Injectable()
export class PermissionGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const handler = context.getHandler();
    const { ctx, client } = context.switchToHttp().getRequest<CtxRequest>();
    if (this.reflector.get<boolean>(WEB_ONLY, handler) && client !== 'web') {
      throw forbidden('WEB_ONLY', 'Esto solo lo puede hacer una persona desde la web');
    }
    if (this.reflector.get<boolean>(IS_PUBLIC, handler)) return true;
    if (!ctx) throw forbidden();
    const permission = this.reflector.get<string>(REQUIRED_PERMISSION, handler);
    if (permission) {
      if (!ctx.tenantId || !ctx.permissions.has(permission)) throw forbidden();
      return true;
    }
    if (this.reflector.get<boolean>(SESSION_ONLY, handler)) return true;
    if (this.reflector.getAllAndOverride<boolean>(PROVISIONAL_OWNER, [handler, context.getClass()])) {
      if (!ctx.ownerOfPrincipal) throw forbidden();
      return true;
    }
    throw forbidden('PERMISSION_NOT_DECLARED', 'Ruta sin permiso declarado');
  }
}
