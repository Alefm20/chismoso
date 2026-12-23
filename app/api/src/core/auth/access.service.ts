// Qué puede hacer una persona ahora mismo, leído de la base. Lo usan el guard, quien
// firma los tokens del asistente y los canales de eventos que siguen abiertos.
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RequestCtx } from '../context/request-context.js';
import { PrismaService, type TenantTx } from '../prisma/prisma.service.js';
import { AGENT_SESSION_PREFIX, agentTokenSecret, PLAN_SESSION_PREFIX, readAgentToken, readSearchToken, signAgentToken, signSearchToken, type AgentClaims } from './agent-token.js';
import type { ClientName } from './client-key.guard.js';
import { loadRole } from './role-permissions.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Cada cuánto se vuelve a comprobar la sesión de un canal abierto. */
export const ACCESS_RECHECK_MS = 10_000;
/** Un fallo suelto de la base no corta el canal; tres seguidos, sí. */
const MAX_FAILED_CHECKS = 3;

export type Access = {
  tenantId: string;
  userId: string;
  sessionVersion: number;
  roleId: string;
  permissions: ReadonlySet<string>;
};

@Injectable()
export class AccessService {
  private readonly logger = new Logger(AccessService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** Null si la persona no está activa o no pertenece a esa empresa (o la empresa no está activa). */
  async load(who: { tenantId: string; userId: string }, client: ClientName): Promise<Access | null> {
    const { tenantId, userId } = who;
    if (!UUID_RE.test(tenantId) || !UUID_RE.test(userId)) return null;
    const [user] = await this.prisma.$queryRaw<{ status: string; session_version: number }[]>`
      SELECT status::text AS status, session_version FROM public.auth_user_profile(${userId}::uuid)`;
    if (user?.status !== 'ACTIVO') return null;
    const tenants = await this.prisma.$queryRaw<{ tenant_id: string; role_id: string }[]>`
      SELECT tenant_id, role_id FROM public.auth_user_tenants(${userId}::uuid)`;
    const member = tenants.find((t) => t.tenant_id === tenantId.toLowerCase());
    if (!member) return null;
    const { permissions } = await this.prisma.withTenant(tenantId, (tx) => loadRole(tx, member.role_id, client));
    return { tenantId, userId, sessionVersion: user.session_version, roleId: member.role_id, permissions };
  }

  /** Personas activas de la empresa con todos esos permisos. */
  async peopleWith(tenantId: string, permissions: readonly string[]): Promise<string[]> {
    return this.prisma.withTenant(tenantId, async (tx) => {
      const members = await tx.membership.findMany({
        where: {
          status: 'ACTIVO',
          archivedAt: null,
          role: { archivedAt: null, AND: permissions.map((key) => ({ permissions: { some: { permission: { key } } } })) },
        },
        select: { userId: true },
      });
      const active = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM public.app_tenant_member_users() WHERE status::text = 'ACTIVO'`;
      const ids = new Set(active.map((u) => u.id));
      return members.map((m) => m.userId).filter((id) => ids.has(id));
    });
  }

  // ---------- Token del asistente ----------

  private get secret() {
    return agentTokenSecret({ AUTH_SECRET: this.config.get<string>('AUTH_SECRET'), AGENT_TOKEN_SECRET: this.config.get<string>('AGENT_TOKEN_SECRET') });
  }

  /** `ttlMs`: lo máximo que puede durar el proceso que lo va a usar. */
  signAgentToken(access: Access, run: { sessionId: string; scope: string; runId: string }, ttlMs: number): Promise<string> {
    const { userId, tenantId, roleId, sessionVersion: sv } = access;
    return signAgentToken({ userId, tenantId, roleId, sv, ...run }, this.secret, ttlMs);
  }

  /** Igual, pero solo sirve para contar búsquedas en Internet. */
  signSearchToken(access: Access, run: { sessionId: string; scope: string; runId: string }, ttlMs: number): Promise<string> {
    const { userId, tenantId, roleId, sessionVersion: sv } = access;
    return signSearchToken({ userId, tenantId, roleId, sv, ...run }, this.secret, ttlMs);
  }

  /** La persona del token, con sus permisos de ahora; null si el token ya no vale. `search`: admite también el de solo contar búsquedas. */
  async fromAgentToken(token: string, { search = false } = {}): Promise<{ access: Access; claims: AgentClaims } | null> {
    const claims = (await readAgentToken(token, this.secret)) ?? (search ? await readSearchToken(token, this.secret) : null);
    const access = claims && (await this.load(claims, 'plugin'));
    if (!claims || !access || access.sessionVersion !== claims.sv || access.roleId !== claims.roleId) return null;
    const running = await this.prisma.withTenant(claims.tenantId, (tx) => isRunning(tx, claims));
    return running ? { access, claims } : null;
  }

  // ---------- Canales abiertos ----------

  /** La petición de `ctx` se admitiría hoy igual que cuando entró. */
  async unchanged(ctx: RequestCtx): Promise<boolean> {
    if (!ctx.tenantId) return false;
    const now = await this.load({ tenantId: ctx.tenantId, userId: ctx.userId }, ctx.client);
    return (
      now !== null &&
      now.sessionVersion === ctx.sessionVersion &&
      now.roleId === ctx.roleId &&
      now.permissions.size === ctx.permissions.size &&
      [...now.permissions].every((p) => ctx.permissions.has(p))
    );
  }

  /** Llama a `onLost` una vez si la sesión o los permisos cambian. Devuelve cómo dejar de vigilar. */
  watch(ctx: RequestCtx, onLost: () => void): () => void {
    const every = Number(this.config.get<string>('ACCESS_RECHECK_MS')) || ACCESS_RECHECK_MS;
    let failed = 0;
    let busy = false;
    let stopped = false;
    const stop = () => {
      stopped = true;
      clearInterval(timer);
    };
    const check = async () => {
      if (busy) return;
      busy = true;
      let ok: boolean;
      try {
        ok = await this.unchanged(ctx);
        failed = 0;
      } catch (err) {
        this.logger.warn(`no se pudo comprobar la sesión de un canal abierto: ${err instanceof Error ? err.name : 'error'}`);
        ok = ++failed < MAX_FAILED_CHECKS;
      }
      busy = false;
      if (ok || stopped) return;
      stop();
      onLost();
    };
    const timer = setInterval(() => void check(), every);
    timer.unref();
    return stop;
  }
}

// Una ejecución terminada no se puede seguir usando, aunque a su token le quede tiempo.
async function isRunning(tx: TenantTx, { sessionId, runId, userId }: AgentClaims): Promise<boolean> {
  if (sessionId.startsWith(PLAN_SESSION_PREFIX)) {
    const plan = { id: sessionId.slice(PLAN_SESSION_PREFIX.length), status: { in: ['APPROVED' as const, 'RUNNING' as const] }, approvedBy: userId };
    return (await tx.agentPlanStep.count({ where: { id: runId, status: 'RUNNING', plan } })) === 1;
  }
  if (sessionId.startsWith(AGENT_SESSION_PREFIX)) {
    if (sessionId !== `${AGENT_SESSION_PREFIX}${runId}`) return false;
    return (await tx.agentRun.count({ where: { id: runId, status: 'RUNNING', goal: { userId } } })) === 1;
  }
  const chat = await tx.assistantSession.findFirst({
    where: { id: sessionId, userId, status: 'RUNNING' },
    select: { messages: { where: { role: 'USER' }, orderBy: { createdAt: 'desc' }, take: 1, select: { id: true } } },
  });
  return chat?.messages[0]?.id === runId;
}
