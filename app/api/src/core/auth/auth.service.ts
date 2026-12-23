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
import { publicIp } from './public-ip.js';

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
export const newToken = () => randomBytes(32).toString('base64url');
/** Lleva delante la empresa: aceptar necesita su bloqueo antes de tocar la invitación. */
export const newInvitationToken = (tenantId: string) => `${tenantId}.${newToken()}`;

/**
 * Pone en fila los cambios de personas, roles, invitaciones y enlaces de una empresa
 * hasta el final de la transacción. Va ANTES de leer nada: así cada cambio ve lo
 * que confirmó el anterior.
 */
export async function lockAccess(tx: TenantTx, tenantId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`acceso:${tenantId}`}, 0))`;
}

export type UserTenant = { tenantId: string; name: string; slug: string; roleId: string; roleKey: string; roleName: string };

const INVITATION_ERRORS: Record<string, [number, string, string]> = {
  invitation_invalid: [404, 'INVITATION_INVALID', 'La invitación no existe'],
  invitation_used: [422, 'INVITATION_USED', 'La invitación ya se usó o se revocó'],
  invitation_expired: [422, 'INVITATION_EXPIRED', 'La invitación ha caducado'],
  password_required: [422, 'PASSWORD_REQUIRED', 'Elige una contraseña para crear tu cuenta'],
  user_disabled: [422, 'USER_DISABLED', 'Tu usuario está desactivado'],
};

const invitationError = (key: string) => {
  const [status, code, message] = INVITATION_ERRORS[key];
  return new AppError(status, code, message);
};

// Hash de nadie: sin usuario también se calcula un scrypt y el tiempo no delata
// si el correo existe.
const NOBODY_HASH = `scrypt$16384$8$1$${Buffer.alloc(16).toString('base64')}$${Buffer.alloc(64).toString('base64')}`;
const ANY_IP = '*';
const ANY_EMAIL = '*';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const MINUTE = 60_000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger('AuthService');
  // REQ-096: 5 fallos por correo e IP en un minuto…
  private readonly byIp = new LoginRateLimiter(5, MINUTE);
  // …y 20 por correo en cinco, para que cambiar de IP no dé intentos sin fin.
  private readonly byEmail = new LoginRateLimiter(20, 5 * MINUTE);
  // …y 100 por IP en diez, contra quien prueba muchos correos. Holgado (una oficina
  // comparte IP) y solo con la IP pública que envía la web: ver publicIp.
  private readonly byOrigin = new LoginRateLimiter(100, 10 * MINUTE);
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

  /**
   * Cuenta el intento antes de comprobar la contraseña (varios a la vez no se saltan
   * el límite) y devuelve cómo descontarlo si era correcta. `ip` es la que envía la web.
   */
  private countAttempt(email: string, ip: string | undefined, peer: string | null): () => void {
    const address = ip ?? peer ?? 'desconocida';
    const origin = publicIp(ip);
    if (this.byIp.isBlocked(email, address) || this.byEmail.isBlocked(email, ANY_IP) || (origin && this.byOrigin.isBlocked(ANY_EMAIL, origin))) {
      throw new AppError(429, 'RATE_LIMITED', 'Demasiados intentos. Espera unos minutos y vuelve a probar.');
    }
    this.byIp.fail(email, address);
    this.byEmail.fail(email, ANY_IP);
    if (origin) this.byOrigin.fail(ANY_EMAIL, origin);
    return () => {
      this.byIp.succeed(email, address);
      this.byEmail.succeed(email, ANY_IP);
      // Entrar con una cuenta propia no borra los fallos contra otras.
      if (origin) this.byOrigin.undo(ANY_EMAIL, origin);
    };
  }

  async login(email: string, password: string, ip: string | undefined, peer: string | null) {
    const discount = this.countAttempt(email, ip, peer);
    const user = await this.byEmailAddress(email);
    const ok = await verifyPassword(password, user?.password_hash ?? NOBODY_HASH);
    if (!user || !ok || user.status !== 'ACTIVO') throw unauthenticated('Correo o contraseña incorrectos');
    discount();
    const profile = await this.profile(user.id);
    return {
      user: { id: user.id, email: profile?.email ?? email, name: profile?.name ?? null, sessionVersion: user.session_version },
      tenants: await this.tenantsOf(user.id),
    };
  }

  /** Invalida todas las sesiones de la persona (sube su versión de sesión). */
  async revokeSessions(userId: string, tx: TenantTx): Promise<void> {
    await tx.$queryRaw`SELECT public.auth_revoke_sessions(${userId}::uuid)`;
  }

  async logout(ctx: RequestCtx): Promise<void> {
    await this.prisma.withAppRole(async (tx) => {
      await this.revokeSessions(ctx.userId, tx);
      await this.recordForUser(tx, ctx.userId, 'sesion.cerrar');
    });
  }

  /**
   * Cambia la contraseña de quien tiene la sesión. Cierra todas, también la actual:
   * devuelve la versión con la que la web renueva la cookie de esta.
   */
  async changePassword(ctx: RequestCtx, current: string, next: string, ip: string | undefined): Promise<number> {
    const profile = await this.profile(ctx.userId);
    if (!profile) throw unauthenticated();
    const email = profile.email.toLowerCase();
    const discount = this.countAttempt(email, ip, ctx.ip);
    const user = await this.byEmailAddress(email);
    if (!(await verifyPassword(current, user?.password_hash))) {
      throw unprocessable('CURRENT_PASSWORD_INVALID', 'La contraseña actual no es correcta');
    }
    discount();
    const hash = await hashPassword(next);
    const token = sha256(newToken());
    return this.prisma.withAppRole(async (tx) => {
      // Con las funciones de recuperación: además anula los enlaces pendientes.
      await tx.$queryRaw`SELECT public.auth_create_password_reset(${email}, ${token}) AS user_id`;
      await tx.$queryRaw`SELECT public.auth_consume_password_reset(${token}, ${hash}) AS user_id`;
      const [row] = await tx.$queryRaw<{ session_version: number }[]>`
        SELECT session_version FROM public.auth_user_profile(${ctx.userId}::uuid)`;
      // Otra versión: la sesión se cerró, o la contraseña cambió, mientras tanto.
      if (row?.session_version !== ctx.sessionVersion + 1) throw unauthenticated();
      await this.recordForUser(tx, ctx.userId, 'usuarios.cambiar_contrasena');
      return row.session_version;
    });
  }

  /**
   * Lo que una persona hace con su propia cuenta queda, en la misma transacción, en la
   * auditoría de sus empresas activas; si no tiene ninguna, en las que tuvo.
   */
  private async recordForUser(tx: TenantTx, userId: string, action: string) {
    const all = await tx.$queryRaw<{ tenant_id: string }[]>`SELECT tenant_id FROM public.auth_memberships_for_user(${userId}::uuid)`;
    const active = await tx.$queryRaw<{ tenant_id: string }[]>`SELECT tenant_id FROM public.auth_user_tenants(${userId}::uuid)`;
    for (const { tenant_id: tenantId } of active.length ? active : all) {
      await this.prisma.setTenant(tx, tenantId);
      await this.audit.record({ tenantId, actorType: 'PERSON', actorId: userId, userId, origin: 'WEB', action, entityType: 'user', entityId: userId }, tx);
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

  /** Anula los enlaces pendientes de esa persona: crear otro, que nadie ve, invalida los anteriores. */
  async voidResetLinks(email: string, tx: TenantTx): Promise<void> {
    await tx.$queryRaw`SELECT public.auth_create_password_reset(${email}, ${sha256(newToken())}) AS user_id`;
  }

  private async consumeReset(tx: TenantTx, token: string, hash: string): Promise<string> {
    const [row] = await tx.$queryRaw<{ user_id: string | null }[]>`
      SELECT public.auth_consume_password_reset(${sha256(token)}, ${hash}) AS user_id`;
    if (!row?.user_id) throw unprocessable('RESET_TOKEN_INVALID', 'El enlace no es válido, ya se usó o ha caducado');
    return row.user_id;
  }

  /** La función de la base también sube la versión de sesión: las abiertas dejan de valer. */
  async confirmPasswordReset(token: string, password: string): Promise<void> {
    await this.assertResetToken(token);
    const hash = await hashPassword(password);
    await this.prisma.withAppRole(async (tx) => {
      await this.recordForUser(tx, await this.consumeReset(tx, token, hash), 'usuarios.cambiar_contrasena');
    });
  }

  /**
   * Rechaza un token que no vale antes de pagar el scrypt. La base no tiene función
   * para mirarlo sin gastarlo: se gasta y se deshace la transacción.
   */
  private async assertResetToken(token: string): Promise<void> {
    const undo = new Error('deshacer');
    await this.prisma
      .withAppRole(async (tx) => {
        await this.consumeReset(tx, token, '');
        throw undo;
      })
      .catch((err: unknown) => {
        if (err !== undo) throw err;
      });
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
    const tenantId = token.split('.')[0];
    const preview = UUID_RE.test(tenantId) ? await this.invitationPreview(token).catch(() => null) : null;
    if (!preview) throw invitationError('invitation_invalid');
    if (preview.used) throw invitationError('invitation_used');
    if (preview.expired) throw invitationError('invitation_expired');
    if (!preview.userExists && !password) throw invitationError('password_required');
    // Quien ya tiene cuenta conserva su contraseña.
    const passwordHash = password && !preview.userExists ? await hashPassword(password) : null;
    try {
      return await this.prisma.withTenant(tenantId, async (tx) => {
        await lockAccess(tx, tenantId);
        const [row] = await tx.$queryRaw<{ user_id: string; tenant_id: string; membership_id: string; role_id: string; user_created: boolean }[]>`
          SELECT * FROM public.auth_accept_invitation(${sha256(token)}, ${name ?? null}, ${passwordHash})`;
        if (row?.tenant_id !== tenantId) throw invitationError('invitation_invalid');
        await this.audit.record(
          {
            tenantId,
            actorType: 'PERSON',
            actorId: row.user_id,
            userId: row.user_id,
            origin: 'WEB',
            action: 'invitaciones.aceptar',
            entityType: 'membership',
            entityId: row.membership_id,
            after: { userId: row.user_id, roleId: row.role_id, status: 'ACTIVO', userCreated: row.user_created },
          },
          tx,
        );
        return { tenantId, userCreated: row.user_created };
      });
    } catch (err) {
      if (err instanceof AppError) throw err;
      const msg = err instanceof Error ? err.message : '';
      const known = Object.keys(INVITATION_ERRORS).find((k) => msg.includes(k));
      throw known ? invitationError(known) : err;
    }
  }
}
