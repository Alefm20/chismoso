import { requestScope, type RequestCtx } from '../context/request-context.js';
import { fakeTenantDb, PERSON, TENANT } from '../prisma/fake-tenant-db.js';
import { AuditService } from './audit.service.js';

const ctx = (over: Partial<RequestCtx>): RequestCtx => ({ userId: PERSON, sessionVersion: 1, tenantId: TENANT, roleId: 'r', permissions: new Set(), client: 'web', ip: null, ...over });

describe('AuditService · quién lo hizo', () => {
  const create = vi.fn(async (a: { data: Record<string, unknown> }) => a.data);
  const service = new AuditService(fakeTenantDb({ auditEvent: { create } }));
  const event = { actorType: 'PERSON' as const, actorId: PERSON, action: 'x', entityType: 'X', entityId: '1' };

  it('con la sesión de la web, la persona; con el token del asistente, el asistente y su conversación', async () => {
    expect(await requestScope.run(ctx({}), () => service.record(event))).toMatchObject({ actorType: 'PERSON', origin: 'WEB', sessionId: null });
    const agent = ctx({ client: 'plugin', agent: { sessionId: 's-1', scope: 'agent' } });
    // Aunque el servicio lo declare como de la persona.
    expect(await requestScope.run(agent, () => service.record(event))).toMatchObject({ actorType: 'AGENT', origin: 'ASISTENTE', userId: PERSON, sessionId: 's-1' });
  });

  it('un trabajador dice la conversación', async () => {
    expect(await service.record({ ...event, tenantId: TENANT, actorType: 'AGENT', sessionId: 'agent-run:1' })).toMatchObject({ origin: 'ASISTENTE', sessionId: 'agent-run:1' });
  });
});
