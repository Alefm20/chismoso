import { type INestApplication, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { MetadataScanner, ModulesContainer } from '@nestjs/core';
import { AUDIT_META, SKIP_AUDIT_TX } from '../../src/core/audit/audit.interceptor.js';
import { REQUIRED_PERMISSION, SESSION_ONLY, WEB_ONLY } from '../../src/core/auth/decorators.js';
import { IS_PUBLIC } from '../../src/core/auth/public.decorator.js';

export type RouteAccess = {
  route: string;
  /** Clave del permiso, 'público', 'sesión' o null si la ruta no declara nada. */
  access: string | null;
  /** Solo desde la web: nunca con el token del asistente. */
  webOnly: boolean;
  write: boolean;
  /** Cómo queda en la auditoría: por el interceptor o por su propio servicio. */
  audit: 'interceptor' | 'servicio';
  auditAction?: string;
};

/** Lo que declara el método de cada ruta registrada, esté o no en OpenAPI. */
export function routeAccess(app: INestApplication): RouteAccess[] {
  const scanner = new MetadataScanner();
  const out: RouteAccess[] = [];
  for (const module of app.get(ModulesContainer).values()) {
    for (const { metatype, instance } of module.controllers.values()) {
      if (!metatype || !instance) continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, metatype) ?? '');
      const proto = Object.getPrototypeOf(instance) as Record<string, unknown>;
      for (const name of scanner.getAllMethodNames(proto)) {
        const handler = proto[name] as object;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        if (method === undefined) continue;
        const path = [base, String(Reflect.getMetadata(PATH_METADATA, handler) ?? '')].flatMap((p) => p.split('/')).filter(Boolean).join('/');
        const verb = RequestMethod[method];
        const permission = Reflect.getMetadata(REQUIRED_PERMISSION, handler) as string | undefined;
        out.push({
          route: `${verb} /${path.replace(/:(\w+)/g, '{$1}')}`,
          access: Reflect.getMetadata(IS_PUBLIC, handler) ? 'público' : (permission ?? (Reflect.getMetadata(SESSION_ONLY, handler) ? 'sesión' : null)),
          webOnly: Reflect.getMetadata(WEB_ONLY, handler) === true,
          write: verb !== 'GET',
          audit: Reflect.getMetadata(SKIP_AUDIT_TX, handler) ? 'servicio' : 'interceptor',
          auditAction: (Reflect.getMetadata(AUDIT_META, handler) as { action: string } | undefined)?.action,
        });
      }
    }
  }
  return out.sort((a, b) => (a.route < b.route ? -1 : 1));
}
