import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ConfigService } from '@nestjs/config';
import { IS_PUBLIC } from './public.decorator.js';
import type { Request } from 'express';

export type ClientName = 'web' | 'plugin';

declare module 'express' {
  interface Request {
    client?: ClientName;
  }
}

// DEC-010: la API solo escucha en 127.0.0.1; cada cliente (web, plugin)
// se identifica con su propia clave y recibe distintos permisos aguas
// abajo (p. ej. el plugin no puede aprobar ni enviar — DEC-016, RULE-011).
@Injectable()
export class ClientKeyGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly reflector: Reflector,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    if (this.reflector.get<boolean>(IS_PUBLIC, context.getHandler())) {
      return true;
    }
    const req = context.switchToHttp().getRequest<Request>();
    const key = req.header('x-client-key');
    if (!key) throw new UnauthorizedException('missing X-Client-Key');

    if (key === this.config.get<string>('WEB_CLIENT_KEY')) {
      req.client = 'web';
      return true;
    }
    if (key === this.config.get<string>('PLUGIN_CLIENT_KEY')) {
      req.client = 'plugin';
      return true;
    }
    throw new UnauthorizedException('invalid X-Client-Key');
  }
}
