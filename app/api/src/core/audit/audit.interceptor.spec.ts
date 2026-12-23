// Interceptor de auditoría: registra las escrituras con éxito en la
// misma transacción y no registra las que fallan.
import { Reflector } from '@nestjs/core';
import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { requestScope, writeScope } from '../context/request-context.js';
import { AUDIT_META, AuditInterceptor, SKIP_AUDIT_TX } from './audit.interceptor.js';

const TENANT = '11111111-1111-4111-8111-111111111111';

function setup(method: string, ctx: unknown = { userId: 'u-1', tenantId: TENANT, roleId: 'r', permissions: new Set(), ip: '1.2.3.4', client: 'web' }) {
  const tx = { id: 'tx' };
  const prisma = { withTenant: vi.fn((_t: string, fn: (tx: unknown) => Promise<unknown>) => fn(tx)) };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const interceptor = new AuditInterceptor(new Reflector(), prisma as never, audit as never);
  const handler = () => undefined;
  Reflect.defineMetadata(AUDIT_META, { action: 'roles.crear', entityType: 'role' }, handler);
  const context = {
    getHandler: () => handler,
    getClass: () => Object,
    switchToHttp: () => ({ getRequest: () => ({ method, ctx, path: '/roles' }) }),
  } as unknown as ExecutionContext;
  return { tx, prisma, audit, interceptor, context };
}

describe('AuditInterceptor', () => {
  it('REQ-098: una escritura con éxito deja un AuditEvent con actor, tenant, acción, antes y después en la misma tx', async () => {
    const { tx, audit, interceptor, context } = setup('POST');
    let seenTx: unknown;
    const next: CallHandler = {
      handle: () => {
        const scope = writeScope.getStore();
        seenTx = scope?.tx;
        Object.assign(scope!.audit, { entityId: 'r-9', before: null, after: { name: 'Nuevo' } });
        return of({ id: 'r-9' });
      },
    };
    await expect(lastValueFrom(interceptor.intercept(context, next))).resolves.toEqual({ id: 'r-9' });
    expect(seenTx).toBe(tx);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ tenantId: TENANT, actorType: 'PERSON', actorId: 'u-1', action: 'roles.crear', entityType: 'role', entityId: 'r-9', after: { name: 'Nuevo' }, ip: '1.2.3.4' }),
      tx,
    );
  });

  it('lo que escribe el asistente queda a su nombre, con la persona y la conversación', async () => {
    const agent = { userId: 'u-1', tenantId: TENANT, roleId: 'r', permissions: new Set(), ip: null, client: 'plugin', agent: { sessionId: 's-1', scope: 'agent' } };
    const { audit, interceptor, context } = setup('POST', agent);
    await lastValueFrom(interceptor.intercept(context, { handle: () => of({}) }));
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ actorType: 'AGENT', origin: 'ASISTENTE', userId: 'u-1', sessionId: 's-1' }), expect.anything());
  });

  it('una escritura que falla no deja AuditEvent', async () => {
    const { audit, interceptor, context } = setup('PATCH');
    const next: CallHandler = { handle: () => throwError(() => new Error('falla')) };
    await expect(lastValueFrom(interceptor.intercept(context, next))).rejects.toThrow('falla');
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('una escritura que declara skip (vista previa) no deja AuditEvent', async () => {
    const { audit, interceptor, context } = setup('POST');
    const next: CallHandler = {
      handle: () => {
        Object.assign(writeScope.getStore()!.audit, { skip: true });
        return of({ dryRun: true });
      },
    };
    await expect(lastValueFrom(interceptor.intercept(context, next))).resolves.toEqual({ dryRun: true });
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('las lecturas y las rutas sin empresa activa no se auditan ni abren transacción', async () => {
    const withTenant = { userId: 'u-1', tenantId: TENANT, roleId: 'r', permissions: new Set(), ip: null };
    for (const [method, ctx] of [['GET', withTenant], ['POST', null]] as const) {
      const { prisma, audit, interceptor, context } = setup(method, ctx);
      await lastValueFrom(interceptor.intercept(context, { handle: () => of(1) }));
      expect(prisma.withTenant).not.toHaveBeenCalled();
      expect(audit.record).not.toHaveBeenCalled();
    }
  });

  it('una ruta con @SkipAuditTx no se envuelve en una transacción: audita por su cuenta con el contexto de la persona', async () => {
    const { prisma, audit, interceptor, context } = setup('POST');
    Reflect.defineMetadata(SKIP_AUDIT_TX, true, context.getHandler());
    let seen: unknown;
    const next: CallHandler = {
      handle: () => {
        seen = requestScope.getStore();
        return of('ok');
      },
    };
    await expect(lastValueFrom(interceptor.intercept(context, next))).resolves.toBe('ok');
    expect(seen).toMatchObject({ userId: 'u-1', tenantId: TENANT });
    expect(prisma.withTenant).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });
});
