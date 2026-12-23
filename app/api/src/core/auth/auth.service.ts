// Entrar, cerrar sesión, recuperar la contraseña e invitaciones. El acceso a
// `user` y `password_reset_token` va solo por funciones SECURITY DEFINER de la
// base. No se envían correos ni se escriben enlaces en el registro: el enlace
// solo sale en la respuesta a quien tiene usuarios.gestionar (IamService).
import { createHash, randomBytes } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../audit/audit.service.js';
import type { RequestCtx } from '../context/request-context.js';
import { AppError, notFound, unauthenticated, unprocessable } from '../errors/app-error.js';
import { PrismaService, type TenantTx } from '../prisma/prisma.service.js';
import { LoginRateLimiter } from './login-rate-limiter.js';
import { hashPassword, verifyPassword } from './password.js';

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');

export type UserTenant = { tenantId: string; name: string; slug: string; roleId: string; roleKey: string; roleName: string };

const INVITATION_ERRORS: Record<string, [number, string, string]> = {
  invitation_invalid: [404, 'INVITATION_INVALID', 'La invitación no existe'],
  invitation_used: [422, 'INVITATION_USED', 'La invitación ya se usó o se revocó'],
  invitation_expired: [422, 'INVITATION_EXPIRED', 'La invitación ha caducado'],
  password_required: [422, 'PASSWORD_REQUIRED', 'Elige una contraseña para crear tu cuenta'],
  user_disabled: [422, 'USER_DISABLED', 'Tu usuario está desactivado'],
};

// Hash de nadie: sin usuario también se calcula un scrypt y el tiempo no delata
// si el correo existe.
const NOBODY_HASH = `scrypt$16384$8$1$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(64).toString('base64')}`;
const ANY_IP = '*';
const MINUTE = 60_000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger('AuthService');
  // REQ-096: 5 fallos por correo e IP en un minuto…
  private readonly byIp = new LoginRateLimiter(5, MINUTE);
  // …y 20 por correo en cinco, para que cambiar de IP no dé intentos sin fin.
  private readonly byEmail = new LoginRateLimiter(20, 5 * MINUTE);
  private readonly resetRequests = new LoginRateLimiter(3, 60 * MINUTE);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  private link(path: string, token: string) {
    const origin = (this.config.get<string>('WEB_ORIGIN') || 'http://localhost:3000').replace(/\/$/, '');
    return `${origin}${path}?token=${token}`;
  }

  invitationLink(token: string) {
    return this.link('/invitacion', token);
  }

  async tenantsOf(userId: string): Promise<UserTenant[]> {
    const rows = await this.prisma.$queryRaw<
      { tenant_id: string; tenant_name: string; tenant_slug: string; role_id: string; role_key: string; role_name: string }[]
    >`SELECT * FROM public.auth_user_tenants(${userId}::uuid)`;
    return rows.map((r) => ({ tenantId: r.tenant_id, name: r.tenant_name, slug: r.tenant_slug, roleId: r.role_id, roleKey: r.role_key, roleName: r.role_name }));
  }

  async profile(userId: string) {
    const [u] = await this.prisma.$queryRaw<{ id: string; email: string; name: string | null; status: string }[]>`
      SELECT id, email, name, status::text AS status FROM public.auth_user_profile(${userId}::uuid)`;
    return u ?? null;
  }

  private async byEmailAddress(email: string) {
    const [user] = await this.prisma.$queryRaw<{ id: string; password_hash: string | null; status: string; session_version: number }[]>`
      SELECT id, password_hash, status::text AS status, session_version FROM public.auth_user_by_email(${email})`;
    return user;
  }

  async login(email: string, password: string, ip: string) {
    if (this.byIp.isBlocked(email, ip) || this.byEmail.isBlocked(email, ANY_IP)) {
      throw new AppError(429, 'RATE_LIMITED', 'Demasiados intentos. Espera unos minutos y vuelve a probar.');
    }
    // Cuenta antes de comprobar: varios intentos a la vez no se saltan el límite.
    this.byIp.fail(email, ip);
    this.byEmail.fail(email, ANY_IP);
    const user = await this.byEmailAddress(email);
    const ok = await verifyPassword(password, user?.password_hash ?? NOBODY_HASH);
    if (!user || !ok || user.status !== 'ACTIVO') throw unauthenticated('Correo o contraseña incorrectos');
    this.byIp.succeed(email, ip);
    this.byEmail.succeed(email, ANY_IP);
    const profile = await this.profile(user.id);
    return {
      user: { id: user.id, email: profile?.email ?? email, name: profile?.name ?? null, sessionVersion: user.session_version },
      tenants: await this.tenantsOf(user.id),
    };
  }

  /** Invalida todas las sesiones de la persona (sube su versión de sesión). */
  async revokeSessions(userId: string, tx: Pick<TenantTx, '$queryRaw'> = this.prisma): Promise<void> {
    await tx.$queryRaw`SELECT public.auth_revoke_sessions(${userId}::uuid)`;
  }

  async logout(ctx: RequestCtx): Promise<void> {
    await this.revokeSessions(ctx.userId);
    await this.recordForUser(ctx.userId, 'sesion.cerrar');
  }

  /** Lo que una persona hace con su propia cuenta queda en la auditoría de sus empresas. */
  private async recordForUser(userId: string, action: string) {
    for (const t of await this.tenantsOf(userId)) {
      await this.audit.record({ tenantId: t.tenantId, actorType: 'PERSON', actorId: userId, userId, origin: 'WEB', action, entityType: 'user', entityId: userId });
    }
  }

  /** Sin esperar: el tiempo de respuesta no delata si el correo existe. */
  requestPasswordResetInBackground(email: string): void {
    this.requestPasswordReset(email).catch((err: unknown) =>
      this.logger.error(`Fallo al anotar una petición de recuperación: ${err instanceof Error ? err.name : 'error'}`),
    );
  }

  private async requestPasswordReset(email: string): Promise<void> {
    if (this.resetRequests.isBlocked(email, ANY_IP)) return;
    this.resetRequests.fail(email, ANY_IP);
    const user = await this.byEmailAddress(email);
    if (!user || user.status !== 'ACTIVO') return;
    for (const t of await this.tenantsOf(user.id)) {
      // Quien lo pide no está identificado: no se le atribuye a la persona.
      await this.audit.record({
        tenantId: t.tenantId, actorType: 'SYSTEM', userId: null, origin: 'WEB',
        action: 'usuarios.pedir_recuperacion', entityType: 'user', entityId: user.id,
      });
    }
  }

  /** Enlace de un solo uso que caduca en 1 h; anula los anteriores. Null si la persona no está activa. */
  async createPasswordResetLink(email: string, tx: TenantTx) {
    const token = newToken();
    const [row] = await tx.$queryRaw<{ user_id: string | null }[]>`
      SELECT public.auth_create_password_reset(${email}, ${sha256(token)}) AS user_id`;
    if (!row?.user_id) return null;
    return { link: this.link('/recuperar/confirmar', token), expiresAt: new Date(Date.now() + 60 * MINUTE).toISOString() };
  }

  /** La función de la base también sube la versión de sesión: las abiertas dejan de valer. */
  async confirmPasswordReset(token: string, password: string): Promise<void> {
    const hash = await hashPassword(password);
    const [row] = await this.prisma.$queryRaw<{ user_id: string | null }[]>`
      SELECT public.auth_consume_password_reset(${sha256(token)}, ${hash}) AS user_id`;
    if (!row?.user_id) throw unprocessable('RESET_TOKEN_INVALID', 'El enlace no es válido, ya se usó o ha caducado');
    await this.recordForUser(row.user_id, 'usuarios.cambiar_contrasena');
  }

  async invitationPreview(token: string) {
    if (token.length < 10 || token.length > 200) throw notFound('La invitación no existe');
    const [row] = await this.prisma.$queryRaw<
      { email: string; tenant_name: string; role_name: string; expired: boolean; used: boolean; user_exists: boolean }[]
    >`SELECT * FROM public.auth_invitation_preview(${sha256(token)})`;
    if (!row) throw notFound('La invitación no existe');
    return { email: row.email, tenantName: row.tenant_name, roleName: row.role_name, expired: row.expired, used: row.used, userExists: row.user_exists };
  }

  async acceptInvitation(token: string, name: string | undefined, password: string | undefined) {
    const passwordHash = password ? await hashPassword(password) : null;
    let row: { user_id: string; tenant_id: string; membership_id: string; role_id: string; user_created: boolean } | undefined;
    try {
      [row] = await this.prisma.$queryRaw<NonNullable<typeof row>[]>`
        SELECT * FROM public.auth_accept_invitation(${sha256(token)}, ${name ?? null}, ${passwordHash})`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const known = Object.keys(INVITATION_ERRORS).find((k) => msg.includes(k));
      if (!known) throw err;
      const [status, code, message] = INVITATION_ERRORS[known];
      throw new AppError(status, code, message);
    }
    if (!row) throw notFound('La invitación no existe');
    await this.audit.record({
      tenantId: row.tenant_id,
      actorType: 'PERSON',
      actorId: row.user_id,
      userId: row.user_id,
      origin: 'WEB',
      action: 'invitaciones.aceptar',
      entityType: 'membership',
      entityId: row.membership_id,
      after: { userId: row.user_id, roleId: row.role_id, status: 'ACTIVO', userCreated: row.user_created },
    });
    return { tenantId: row.tenant_id, userCreated: row.user_created };
  }
}
