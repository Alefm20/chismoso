// Segundo guard (tras ClientKeyGuard): quién hace la petición.
// 1. @Public() -> pasa.
// 2. Con la clave del plugin: token del asistente (Authorization: Bearer), que ya
//    dice persona y empresa. La cookie no le sirve, ni el token a la web.
// 3. Con la de la web, sesión: cookie de Auth.js (la que toca según WEB_ORIGIN) descifrada con
//    AUTH_SECRET; la persona debe existir, estar activa y tener la misma versión
//    de sesión que el JWT (sube al cerrar sesión, al cambiar la contraseña y al
//    desactivarla). Si no, 401.
// 4. Empresa activa: X-Tenant-Id, siempre comprobada contra sus empresas; sin la
//    cabecera, la única que tenga. Si no pertenece a ella, 403.
// 5. Fija req.ctx. Los permisos se leen de la base en cada petición.
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { CtxRequest, RequestCtx } from '../context/request-context.js';
import { forbidden, unauthenticated } from '../errors/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AccessService } from './access.service.js';
import { ACCEPTS_SEARCH_TOKEN, REQUIRED_PERMISSION, TENANT_HEADER } from './decorators.js';
import { IS_PUBLIC } from './public.decorator.js';
import { loadRole } from './role-permissions.js';
import { decodeSession, isSecureOrigin, readSessionCookie, requireAuthSecret } from './session-token.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly access: AccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const handler = context.getHandler();
    if (this.reflector.get<boolean>(IS_PUBLIC, handler)) return true;
    const req = context.switchToHttp().getRequest<CtxRequest>();
    const client = req.client;
    if (!client) throw unauthenticated();
    if (client === 'plugin') {
      req.ctx = await this.agentCtx(req, this.reflector.get<boolean>(ACCEPTS_SEARCH_TOKEN, handler) === true);
      return true;
    }

    const cookie = readSessionCookie(req.headers.cookie, isSecureOrigin(this.config.get<string>('WEB_ORIGIN')));
    if (!cookie) throw unauthenticated('Inicia sesión para continuar');
    const claims = await decodeSession(cookie.value, requireAuthSecret(this.config.get<string>('AUTH_SECRET')), cookie.name);
    if (!claims || !UUID_RE.test(claims.userId)) throw unauthenticated();

    const [user] = await this.prisma.$queryRaw<{ status: string; session_version: number }[]>`
      SELECT status::text AS status, session_version FROM public.auth_user_profile(${claims.userId}::uuid)`;
    if (!user || user.status !== 'ACTIVO' || user.session_version !== claims.sv) throw unauthenticated();

    const ctx: RequestCtx = {
      userId: claims.userId, sessionVersion: claims.sv, tenantId: null, roleId: null, permissions: new Set(), client, ip: req.ip ?? null,
    };
    // Solo empresas activas en las que es miembro activo.
    const own = await this.prisma.$queryRaw<{ tenant_id: string; role_id: string }[]>`
      SELECT tenant_id, role_id FROM public.auth_user_tenants(${claims.userId}::uuid)`;
    const header = req.headers[TENANT_HEADER];
    const asked = Array.isArray(header) ? header[0] : header;
    const active = asked ? own.find((t) => t.tenant_id === asked.toLowerCase()) : own.length === 1 ? own[0] : undefined;
    if (asked && !active) throw forbidden('TENANT_FORBIDDEN', 'No perteneces a esa empresa');
    if (active) {
      await this.loadRole(ctx, active.tenant_id, active.role_id);
    } else if (this.reflector.get<string>(REQUIRED_PERMISSION, handler)) {
      throw own.length ? forbidden('TENANT_REQUIRED', 'Elige una empresa') : forbidden('NO_TENANT', 'No perteneces a ninguna empresa activa');
    }
    req.ctx = ctx;
    return true;
  }

  private async agentCtx(req: CtxRequest, search: boolean): Promise<RequestCtx> {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (!token) throw unauthenticated('Falta la identidad de la persona que usa el asistente');
    const agent = await this.access.fromAgentToken(token, { search });
    const asked = req.headers[TENANT_HEADER];
    if (!agent || (asked !== undefined && asked !== agent.access.tenantId)) {
      throw unauthenticated('La sesión del asistente no es válida o ha terminado');
    }
    const { access, claims } = agent;
    return { ...access, client: 'plugin', ip: req.ip ?? null, agent: { sessionId: claims.sessionId, scope: claims.scope } };
  }

  private async loadRole(ctx: RequestCtx, tenantId: string, roleId: string): Promise<void> {
    const role = await this.prisma.withTenant(tenantId, (tx) => loadRole(tx, roleId, ctx.client));
    ctx.tenantId = tenantId;
    ctx.roleId = roleId;
    ctx.permissions = role.permissions;
  }
}
