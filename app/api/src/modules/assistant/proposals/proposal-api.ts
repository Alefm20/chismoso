// Lo que una acción necesita para hacer lo mismo que la pantalla: el servicio de la
// pantalla, su auditoría y un ensayo que comprueba la propuesta con ese mismo servicio.
import type { Type } from '@nestjs/common';
import type { AuditService } from '../../../core/audit/audit.service.js';
import { requirePerson, type Viewer } from '../../../core/context/identity.js';
import { requestScope, writeScope, type AuditDraft, type RequestCtx } from '../../../core/context/request-context.js';
import type { TenantTx } from '../../../core/prisma/prisma.service.js';
import type { TenantDb } from '../../../core/prisma/tenant-db.js';

export interface ProposalApi {
  /** La petición en curso: quien pide, al preparar; quien confirma, al ejecutar. */
  request(): RequestCtx;
  /** El servicio que usa la pantalla. */
  service<T>(type: Type<T>): T;
  /**
   * Una escritura con su AuditEvent en la misma transacción, como si llegara por su ruta:
   * `action` y `entityType` son los de su @Audit. Una dentro de otra comparten transacción.
   */
  write<T>(action: string, entityType: string, fn: (tx: TenantTx) => Promise<T>): Promise<T>;
  /** Todas las escrituras de `fn` en una transacción: si falla, no queda ninguna. */
  together<T>(fn: (tx: TenantTx) => Promise<T>): Promise<T>;
  /** Ejecuta `fn` en una transacción que siempre se deshace: valida y calcula, y no guarda nada. */
  rehearse<T>(fn: () => Promise<T>): Promise<T>;
}

class Undo extends Error {
  constructor(readonly value: unknown) {
    super('ensayo de una propuesta');
  }
}

export function proposalApi(deps: { db: TenantDb; audit: AuditService; service: ProposalApi['service'] }, viewer: Viewer): ProposalApi {
  const { tenantId } = viewer;
  const inTx = <T>(fn: (tx: TenantTx, draft: AuditDraft) => Promise<T>) =>
    deps.db.run(tenantId, (tx) => {
      const audit: AuditDraft = {};
      return writeScope.run({ tenantId, tx, audit }, () => fn(tx, audit));
    });

  return {
    request() {
      const ctx = requestScope.getStore();
      if (!ctx) throw new Error('Esta propuesta solo se puede hacer desde una petición');
      return ctx;
    },
    service: deps.service,
    write: (action, entityType, fn) =>
      inTx(async (tx, draft) => {
        const result = await fn(tx);
        await deps.audit.record(
          {
            tenantId,
            actorType: 'PERSON',
            actorId: requirePerson(viewer),
            action,
            entityType: draft.entityType ?? entityType,
            entityId: draft.entityId ?? tenantId,
            before: draft.before ?? null,
            after: draft.after ?? null,
          },
          tx,
        );
        return result;
      }),
    together: (fn) => inTx(fn),
    async rehearse<T>(fn: () => Promise<T>): Promise<T> {
      try {
        return await inTx<T>(async () => {
          throw new Undo(await fn());
        });
      } catch (err) {
        if (err instanceof Undo) return err.value as T;
        throw err;
      }
    },
  };
}
