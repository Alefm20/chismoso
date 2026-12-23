import { createHash, timingSafeEqual } from 'node:crypto';
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { unauthenticated } from '../errors/app-error.js';

export type ClientName = 'web' | 'plugin';

declare module 'express' {
  interface Request {
    client?: ClientName;
  }
}

const digest = (value: string) => createHash('sha256').update(value).digest();
const same = (a: string, b: string | undefined) => !!b && timingSafeEqual(digest(a), digest(b));

// DEC-010: primer guard, en todas las rutas (también las @Public). La clave
// dice de dónde viene la petición (web o plugin); quién la hace lo dice la
// sesión (AuthGuard) y qué puede hacer, PermissionGuard.
@Injectable()
export class ClientKeyGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {
    const web = config.get<string>('WEB_CLIENT_KEY');
    if (web && web === config.get<string>('PLUGIN_CLIENT_KEY')) {
      throw new Error('WEB_CLIENT_KEY y PLUGIN_CLIENT_KEY deben ser distintas');
    }
  }

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request>();
    const key = req.header('x-client-key');
    if (!key) throw unauthenticated('Falta la cabecera X-Client-Key');
    if (same(key, this.config.get<string>('WEB_CLIENT_KEY'))) req.client = 'web';
    else if (same(key, this.config.get<string>('PLUGIN_CLIENT_KEY'))) req.client = 'plugin';
    else throw unauthenticated('X-Client-Key no válida');
    return true;
  }
}
