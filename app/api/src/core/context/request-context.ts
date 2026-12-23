// Contexto de la petición autenticada (req.ctx) y transacción compartida de las
// escrituras. AuthGuard fija `req.ctx`; el interceptor de auditoría lo deja en
// `requestScope` y, en las escrituras, abre la transacción de la empresa y la
// guarda en `writeScope`: el servicio y su AuditEvent van en la misma.
import { AsyncLocalStorage } from 'node:async_hooks';
import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import type { Request } from 'express';
import type { Prisma } from '../../generated/prisma/client.js';
import type { ClientName } from '../auth/client-key.guard.js';
import type { TenantTx } from '../prisma/prisma.service.js';

export type RequestCtx = {
  userId: string;
  /** Versión de sesión con la que entró la petición. */
  sessionVersion: number;
  /** Empresa activa, ya comprobada; null si tiene varias y no dijo cuál. */
  tenantId: string | null;
  roleId: string | null;
  permissions: ReadonlySet<string>;
  /** Desde dónde llega: la web o el plugin del asistente. */
  client: ClientName;
  ip: string | null;
  /** Con la clave del plugin: para qué conversación y pantalla trabaja el asistente. */
  agent?: { sessionId: string; scope: string };
  /** Lo que se está haciendo sale de confirmar esta propuesta del asistente. */
  proposal?: { id: string; sessionId: string | null };
};

/** Lo que el servicio cuenta al interceptor sobre la escritura (antes/después). */
export type AuditDraft = {
  entityType?: string;
  entityId?: string;
  before?: Prisma.InputJsonValue | null;
  after?: Prisma.InputJsonValue | null;
  /** La petición no escribió nada (p. ej. una vista previa): no se registra AuditEvent. */
  skip?: boolean;
};

type WriteScope = { tenantId: string; tx: TenantTx; audit: AuditDraft };

export const requestScope = new AsyncLocalStorage<RequestCtx>();
export const writeScope = new AsyncLocalStorage<WriteScope>();

export type CtxRequest = Request & { ctx?: RequestCtx };

/** `req.ctx` de una ruta protegida (AuthGuard ya lo fijó). */
export const Ctx = createParamDecorator((_: unknown, context: ExecutionContext): RequestCtx => {
  const ctx = context.switchToHttp().getRequest<CtxRequest>().ctx;
  if (!ctx) throw new Error('Ctx usado en una ruta sin sesión');
  return ctx;
});

/** Contexto con empresa activa: las rutas con @RequirePermission lo garantizan. */
export function tenantOf(ctx: RequestCtx): string {
  if (!ctx.tenantId) throw new Error('Ruta de empresa sin empresa activa');
  return ctx.tenantId;
}
