// Segundo guard (tras ClientKeyGuard): quién hace la petición.
// 1. @Public() -> pasa.
// 2. Sesión: cookie de Auth.js (la que toca según WEB_ORIGIN) descifrada con
//    AUTH_SECRET; la persona debe existir, estar activa y tener la misma versión
//    de sesión que el JWT (sube al cerrar sesión, al cambiar la contraseña y al
//    desactivarla). Si no, 401.
// 3. Empresa activa: X-Tenant-Id, siempre comprobada contra sus empresas; sin la
//    cabecera, la única que tenga. Si no pertenece a ella, 403.
// 4. Fija req.ctx. Los permisos se leen de la base en cada petición.
import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { CtxRequest, RequestCtx } from '../context/request-context.js';
import { forbidden, unauthenticated } from '../errors/app-error.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PROVISIONAL_OWNER, REQUIRED_PERMISSION, TENANT_HEADER } from './decorators.js';
import { PLUGIN_DENIED_PERMISSIONS } from './permission-registry.js';
import { IS_PUBLIC } from './public.decorator.js';
import { decodeSession, isSecureOrigin, readSessionCookie, requireAuthSecret } from './session-token.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const handler = context.getHandler();
    if (this.reflector.get<boolean>(IS_PUBLIC, handler)) return true;
    const req = context.switchToHttp().getRequest<CtxRequest>();
    const client = req.client;
    if (!client) throw unauthenticated();

    const cookie = readSessionCookie(req.headers.cookie, isSecureOrigin(this.config.get<string>('WEB_ORIGIN')));
    if (!cookie) throw unauthenticated('Inicia sesión para continuar');
    const claims = await decodeSession(cookie.value, requireAuthSecret(this.config.get<string>('AUTH_SECRET')), cookie.name);
    if (!claims || !UUID_RE.test(claims.userId)) throw unauthenticated();

    const [user] = await this.prisma.$queryRaw<{ status: string; session_version: number }[]>`
      SELECT status::text AS status, session_version FROM public.auth_user_profile(${claims.userId}::uuid)`;
    if (!user || user.status !== 'ACTIVO' || user.session_version !== claims.sv) throw unauthenticated();

    const ctx: RequestCtx = {
      userId: claims.userId, tenantId: null, roleId: null, permissions: new Set(), ownerOfPrincipal: false, client, ip: req.ip ?? null,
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
    } else if (this.reflector.get<string>(REQUIRED_PERMISSION, handler) || this.reflector.get<boolean>(PROVISIONAL_OWNER, context.getClass())) {
      throw own.length ? forbidden('TENANT_REQUIRED', 'Elige una empresa') : forbidden('NO_TENANT', 'No perteneces a ninguna empresa activa');
    }
    req.ctx = ctx;
    return true;
  }

  private async loadRole(ctx: RequestCtx, tenantId: string, roleId: string): Promise<void> {
    const { role, tenant } = await this.prisma.withTenant(tenantId, async (tx) => ({
      role: await tx.role.findFirst({
        where: { id: roleId, archivedAt: null },
        select: { key: true, tenantId: true, permissions: { select: { permission: { select: { key: true } } } } },
      }),
      tenant: await tx.tenant.findFirst({ where: { id: tenantId }, select: { isPrincipal: true } }),
    }));
    const keys = role?.permissions.map((p) => p.permission.key) ?? [];
    ctx.tenantId = tenantId;
    ctx.roleId = roleId;
    // El plugin actúa por la persona, pero nunca con estos permisos.
    ctx.permissions = new Set(ctx.client === 'plugin' ? keys.filter((k) => !PLUGIN_DENIED_PERMISSIONS.has(k)) : keys);
    ctx.ownerOfPrincipal = role?.tenantId === null && role.key === 'dueno' && tenant?.isPrincipal === true;
  }
}
