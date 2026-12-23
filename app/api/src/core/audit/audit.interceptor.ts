// Auditoría automática: cada POST, PUT, PATCH y DELETE con éxito de una ruta con
// @RequirePermission deja un AuditEvent (persona, origen, acción, antes y
// después) en la MISMA transacción que la escritura. Si el handler falla, la
// transacción se deshace y no queda nada. Las rutas @ProvisionalOwner y las que
// llevan @SkipAuditTx auditan por su cuenta: algunas duran minutos (SSE).
import { CallHandler, ExecutionContext, Injectable, NestInterceptor, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { from, lastValueFrom, Observable } from 'rxjs';
import type { Prisma } from '../../generated/prisma/client.js';
import { PROVISIONAL_OWNER, REQUIRED_PERMISSION, SESSION_ONLY } from '../auth/decorators.js';
import { requestScope, writeScope, type AuditDraft, type CtxRequest } from '../context/request-context.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuditService } from './audit.service.js';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const AUDIT_META = 'auditAction';

/** Acción y entidad del AuditEvent de una ruta de escritura (p. ej. 'usuarios.invitar', 'invitation'). */
export const Audit = (action: string, entityType: string) => SetMetadata(AUDIT_META, { action, entityType });

export const SKIP_AUDIT_TX = 'skipAuditTx';
/** Para rutas de larga duración: sin transacción única; su servicio audita cada paso. */
export const SkipAuditTx = () => SetMetadata(SKIP_AUDIT_TX, true);

function toJson(value: unknown): Prisma.InputJsonValue | null {
  if (value === undefined || value === null) return null;
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

@Injectable()
export class AuditInterceptor implements NestInterceptor {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const req = context.switchToHttp().getRequest<CtxRequest>();
    const ctx = req.ctx;
    if (!ctx) return next.handle();
    // El handler se ejecuta al suscribirse: el contexto se fija en ese momento.
    const withCtx = new Observable<unknown>((sub) => requestScope.run(ctx, () => next.handle().subscribe(sub)));
    const tenantId = ctx.tenantId;
    if (!WRITE_METHODS.has(req.method) || !tenantId || this.auditsItself(context)) return withCtx;
    const meta = this.reflector.get<{ action: string; entityType: string } | undefined>(AUDIT_META, context.getHandler());
    const action = meta?.action ?? `${req.method} ${(req.route as { path?: string } | undefined)?.path ?? 'ruta'}`;

    return from(
      this.prisma.withTenant(tenantId, (tx) => {
        const draft: AuditDraft = {};
        return writeScope.run({ tenantId, tx, audit: draft }, async () => {
          const result = await lastValueFrom(withCtx, { defaultValue: undefined });
          if (draft.skip) return result;
          await this.audit.record(
            {
              tenantId,
              actorType: ctx.client === 'plugin' ? 'AGENT' : 'PERSON',
              actorId: ctx.userId,
              userId: ctx.userId,
              origin: ctx.client === 'plugin' ? 'ASISTENTE' : 'WEB',
              action,
              entityType: draft.entityType ?? meta?.entityType ?? context.getClass().name,
              entityId: draft.entityId ?? tenantId,
              before: draft.before ?? null,
              after: draft.after !== undefined ? draft.after : toJson(result),
              ip: ctx.ip,
            },
            tx,
          );
          return result;
        });
      }),
    );
  }

  private auditsItself(context: ExecutionContext): boolean {
    const handler = context.getHandler();
    if (this.reflector.get<boolean>(SKIP_AUDIT_TX, handler) || this.reflector.get<boolean>(SESSION_ONLY, handler)) return true;
    if (this.reflector.get<string>(REQUIRED_PERMISSION, handler)) return false;
    return this.reflector.getAllAndOverride<boolean>(PROVISIONAL_OWNER, [handler, context.getClass()]) === true;
  }
}
