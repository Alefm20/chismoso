// Empresa, usuarios, roles y permisos del tenant activo. Todo acceso a
// datos de negocio pasa por TenantDb.run (withTenant + RLS). Las escrituras
// cuentan su antes/después al interceptor de auditoría con db.describe().
import { Injectable } from '@nestjs/common';
import type { z } from 'zod';
import type { Prisma } from '../../generated/prisma/client.js';
import { AuthService, lockAccess, newInvitationToken, sha256 } from '../auth/auth.service.js';
import { PERMISSION_KEYS, PERMISSION_REGISTRY, type PermissionKey } from '../auth/permission-registry.js';
import { loadRole } from '../auth/role-permissions.js';
import { tenantOf, type RequestCtx } from '../context/request-context.js';
import { conflict, forbidden, notFound, unauthenticated, unprocessable } from '../errors/app-error.js';
import type { TenantTx } from '../prisma/prisma.service.js';
import { TenantDb } from '../prisma/tenant-db.js';
import type { CreateRoleSchema, UpdateMemberSchema, UpdateRoleSchema, UpdateTenantSchema } from './iam.schemas.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INVITATION_DAYS = 7;
// Los enlaces de recuperación duran 1 h; el doble, por si los relojes no van iguales.
const RESET_LINK_WINDOW_MS = 2 * 3600 * 1000;

/** Acción con la que se audita la creación de un enlace; `voidPreparedBy` los busca por ella. */
export const RESET_LINK_ACTION = 'usuarios.enlace_recuperacion';

const LIVE_INVITATION = () => ({ acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }) satisfies Prisma.InvitationWhereInput;

export function assertUuid(id: string): string {
  if (!UUID_RE.test(id)) throw notFound();
  return id;
}

function slugify(name: string): string {
  const s = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return s || 'rol';
}

const order = (keys: string[]) => PERMISSION_KEYS.filter((k) => keys.includes(k));

@Injectable()
export class IamService {
  constructor(
    private readonly db: TenantDb,
    private readonly auth: AuthService,
  ) {}

  /**
   * Escritura sobre personas, roles o invitaciones: de una en una por empresa y con
   * los permisos que el actor tiene al llegarle el turno, no los que leyó el guard.
   */
  private write<T>(ctx: RequestCtx, permission: PermissionKey, fn: (tx: TenantTx, actor: RequestCtx) => Promise<T>): Promise<T> {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      await lockAccess(tx, tenantId);
      const [user] = await tx.$queryRaw<{ status: string; session_version: number }[]>`
        SELECT status::text AS status, session_version FROM public.auth_user_profile(${ctx.userId}::uuid)`;
      if (user?.status !== 'ACTIVO' || user.session_version !== ctx.sessionVersion) throw unauthenticated();
      const m = await tx.membership.findFirst({ where: { userId: ctx.userId, status: 'ACTIVO', archivedAt: null } });
      if (!m) throw forbidden('TENANT_FORBIDDEN', 'No perteneces a esa empresa');
      const { permissions } = await loadRole(tx, m.roleId, ctx.client);
      if (!permissions.has(permission)) throw forbidden();
      return fn(tx, { ...ctx, roleId: m.roleId, permissions });
    });
  }

  // ---------- Me ----------
  async me(ctx: RequestCtx) {
    const [user, tenants] = await Promise.all([this.auth.profile(ctx.userId), this.auth.tenantsOf(ctx.userId)]);
    const active = ctx.tenantId ? tenants.find((t) => t.tenantId === ctx.tenantId) : undefined;
    return {
      user: { id: ctx.userId, email: user?.email ?? '', name: user?.name ?? null },
      tenants,
      activeTenantId: active?.tenantId ?? null,
      role: active ? { id: active.roleId, key: active.roleKey, name: active.roleName } : null,
      permissions: active ? order([...ctx.permissions]) : [],
    };
  }

  // ---------- Empresa ----------
  private tenantView(t: { id: string; name: string; slug: string; isPrincipal: boolean; baseCurrency: string; timezone: string; country: string }) {
    return { id: t.id, name: t.name, slug: t.slug, isPrincipal: t.isPrincipal, baseCurrency: t.baseCurrency, timezone: t.timezone, country: t.country };
  }

  async getTenant(ctx: RequestCtx) {
    const tenantId = tenantOf(ctx);
    const t = await this.db.run(tenantId, (tx) => tx.tenant.findFirst({ where: { id: tenantId } }));
    if (!t) throw notFound();
    return this.tenantView(t);
  }

  async updateTenant(ctx: RequestCtx, input: z.infer<typeof UpdateTenantSchema>) {
    const tenantId = tenantOf(ctx);
    return this.db.run(tenantId, async (tx) => {
      const before = await tx.tenant.findFirst({ where: { id: tenantId } });
      if (!before) throw notFound();
      const after = await tx.tenant.update({ where: { id: tenantId }, data: input });
      this.db.describe({ entityType: 'tenant', entityId: tenantId, before: this.tenantView(before), after: this.tenantView(after) });
      return this.tenantView(after);
    });
  }

  // ---------- Usuarios ----------
  private memberUsers(tx: TenantTx) {
    return tx.$queryRaw<{ id: string; email: string; name: string | null; status: string }[]>`
      SELECT id, email, name, status::text AS status FROM public.app_tenant_member_users()`;
  }

  async listUsers(ctx: RequestCtx) {
    return this.db.run(tenantOf(ctx), async (tx) => {
      const [members, users, invitations] = await Promise.all([
        tx.membership.findMany({ where: { archivedAt: null }, include: { role: { select: { name: true } } }, orderBy: { createdAt: 'asc' } }),
        this.memberUsers(tx),
        tx.invitation.findMany({
          where: LIVE_INVITATION(),
          include: { role: { select: { name: true } } },
          orderBy: { createdAt: 'desc' },
        }),
      ]);
      const byId = new Map(users.map((u) => [u.id, u]));
      return {
        members: members.map((m) => ({
          userId: m.userId,
          email: byId.get(m.userId)?.email ?? '',
          name: byId.get(m.userId)?.name ?? null,
          status: m.status,
          roleId: m.roleId,
          roleName: m.role.name,
        })),
        invitations: invitations.map((i) => ({ id: i.id, email: i.email, roleId: i.roleId, roleName: i.role.name, expiresAt: i.expiresAt.toISOString() })),
      };
    });
  }

  private async visibleRole(tx: TenantTx, roleId: string) {
    const role = await tx.role.findFirst({ where: { id: roleId, archivedAt: null } });
    if (!role) throw unprocessable('ROLE_INVALID', 'El rol no existe en esta empresa');
    return role;
  }

  private async rolePermissionKeys(tx: TenantTx, roleId: string): Promise<string[]> {
    const rows = await tx.rolePermission.findMany({ where: { roleId }, select: { permission: { select: { key: true } } } });
    return rows.map((r) => r.permission.key);
  }

  /** Techo de permisos: nadie concede (asignando un rol o editándolo) lo que no tiene. */
  private assertWithinActor(ctx: RequestCtx, keys: string[], code = 'ROLE_ABOVE_ACTOR') {
    const extra = keys.filter((k) => !ctx.permissions.has(k));
    if (extra.length) {
      throw forbidden(code, code === 'ROLE_ABOVE_ACTOR' ? 'Ese rol tiene permisos que tú no tienes' : 'Esa persona tiene permisos que tú no tienes');
    }
  }

  /** ¿Se queda la empresa sin Dueño (rol plantilla, persona activa) si `userId` deja de serlo? */
  private async isLastOwner(tx: TenantTx, userId: string) {
    const role = await tx.role.findFirstOrThrow({ where: { tenantId: null, key: 'dueno' } });
    // Bloquea las filas: dos cambios a la vez se cuentan uno detrás de otro.
    const owners = await tx.$queryRaw<{ user_id: string }[]>`
      SELECT user_id FROM public.membership
       WHERE role_id = ${role.id}::uuid AND status = 'ACTIVO' AND archived_at IS NULL
       ORDER BY id FOR UPDATE`;
    if (!owners.some((o) => o.user_id === userId)) return false;
    const active = new Set((await this.memberUsers(tx)).filter((u) => u.status === 'ACTIVO').map((u) => u.id));
    return !owners.some((o) => o.user_id !== userId && active.has(o.user_id));
  }

  async invite(ctx: RequestCtx, email: string, roleId: string) {
    const tenantId = tenantOf(ctx);
    const token = newInvitationToken(tenantId);
    return this.write(ctx, 'usuarios.gestionar', async (tx, actor) => {
      const role = await this.visibleRole(tx, roleId);
      this.assertWithinActor(actor, await this.rolePermissionKeys(tx, role.id));
      const users = await this.memberUsers(tx);
      const existing = users.find((u) => u.email.toLowerCase() === email);
      if (existing) {
        const m = await tx.membership.findFirst({ where: { userId: existing.id, archivedAt: null } });
        if (m?.status === 'ACTIVO') throw conflict('ALREADY_MEMBER', 'Esa persona ya es miembro de la empresa');
        if (m) this.assertWithinActor(actor, await this.rolePermissionKeys(tx, m.roleId), 'MEMBER_ABOVE_ACTOR');
      }
      // Reinvitar anula la anterior: tampoco se puede con una de un rol superior.
      const pending = await tx.invitation.findMany({ where: { ...LIVE_INVITATION(), email: { equals: email, mode: 'insensitive' } }, select: { roleId: true } });
      for (const p of pending) this.assertWithinActor(actor, await this.rolePermissionKeys(tx, p.roleId));
      await this.revokeInvitations(tx, { email: { equals: email, mode: 'insensitive' } });
      const inv = await tx.invitation.create({
        data: {
          tenantId,
          email,
          roleId: role.id,
          tokenHash: sha256(token),
          invitedBy: ctx.userId,
          expiresAt: new Date(Date.now() + INVITATION_DAYS * 24 * 3600 * 1000),
        },
      });
      const view = { id: inv.id, email: inv.email, roleId: role.id, roleName: role.name, expiresAt: inv.expiresAt.toISOString() };
      this.db.describe({ entityType: 'invitation', entityId: inv.id, before: null, after: view });
      // No se envían correos: el enlace sale una sola vez, en esta respuesta.
      return { ...view, link: this.auth.invitationLink(token) };
    });
  }

  async revokeInvitation(ctx: RequestCtx, id: string) {
    assertUuid(id);
    return this.write(ctx, 'usuarios.gestionar', async (tx, actor) => {
      const inv = await tx.invitation.findFirst({ where: { ...LIVE_INVITATION(), id }, include: { role: { select: { name: true } } } });
      if (!inv) throw notFound('No hay una invitación pendiente con ese identificador');
      this.assertWithinActor(actor, await this.rolePermissionKeys(tx, inv.roleId));
      await this.revokeInvitations(tx, { id });
      this.db.describe({ entityId: id, before: { email: inv.email, roleId: inv.roleId, roleName: inv.role.name }, after: { revoked: true } });
      return { ok: true as const };
    });
  }

  private async revokeInvitations(tx: TenantTx, where: Prisma.InvitationWhereInput) {
    await tx.invitation.updateMany({ where: { ...where, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  /** Lo que esas personas dejaron preparado: sus invitaciones y los enlaces que pidieron para otras. */
  private async voidPreparedBy(tx: TenantTx, userIds: string[]) {
    await this.revokeInvitations(tx, { invitedBy: { in: userIds } });
    const asked = await tx.auditEvent.findMany({
      where: { action: RESET_LINK_ACTION, userId: { in: userIds }, occurredAt: { gte: new Date(Date.now() - RESET_LINK_WINDOW_MS) } },
      select: { entityId: true },
    });
    await this.voidLinksOf(tx, asked.map((e) => e.entityId));
  }

  private async voidLinksOf(tx: TenantTx, userIds: string[]) {
    const ids = new Set(userIds);
    if (!ids.size) return;
    for (const u of await this.memberUsers(tx)) if (ids.has(u.id)) await this.auth.voidResetLinks(u.email, tx);
  }

  /**
   * Quien tiene el enlace elige la contraseña de esa persona: nunca para quien
   * tiene más permisos ni para quien también pertenece a otra empresa.
   */
  async passwordResetLink(ctx: RequestCtx, userId: string) {
    assertUuid(userId);
    if (userId === ctx.userId) throw unprocessable('CANNOT_MODIFY_SELF', 'Cambia tu contraseña desde tu cuenta');
    const tenantId = tenantOf(ctx);
    return this.write(ctx, 'usuarios.gestionar', async (tx, actor) => {
      const m = await tx.membership.findFirst({ where: { userId, archivedAt: null } });
      if (!m) throw notFound('Ese usuario no es miembro de la empresa');
      this.assertWithinActor(actor, await this.rolePermissionKeys(tx, m.roleId), 'MEMBER_ABOVE_ACTOR');
      const all = await tx.$queryRaw<{ tenant_id: string }[]>`
        SELECT tenant_id FROM public.auth_memberships_for_user(${userId}::uuid)`;
      if (all.some((x) => x.tenant_id !== tenantId)) {
        throw forbidden('MEMBER_OF_OTHER_TENANT', 'Esa persona también pertenece a otra empresa: no puedes cambiar su acceso');
      }
      const user = (await this.memberUsers(tx)).find((u) => u.id === userId);
      const reset = user && m.status === 'ACTIVO' ? await this.auth.createPasswordResetLink(user.email, tx) : null;
      if (!reset) throw conflict('MEMBER_NOT_ACTIVE', 'Esa persona está desactivada: reactívala antes');
      this.db.describe({ entityType: 'user', entityId: userId, before: null, after: { expiresAt: reset.expiresAt } });
      return reset;
    });
  }

  async updateMember(ctx: RequestCtx, userId: string, input: z.infer<typeof UpdateMemberSchema>) {
    assertUuid(userId);
    if (userId === ctx.userId) throw unprocessable('CANNOT_MODIFY_SELF', 'No puedes cambiar tu propio rol ni desactivarte');
    return this.write(ctx, 'usuarios.gestionar', async (tx, actor) => {
      const m = await tx.membership.findFirst({ where: { userId, archivedAt: null }, include: { role: { select: { name: true } } } });
      if (!m) throw notFound('Ese usuario no es miembro de la empresa');
      // Superiores: no se toca a quien tiene permisos que el gestor no tiene.
      this.assertWithinActor(actor, await this.rolePermissionKeys(tx, m.roleId), 'MEMBER_ABOVE_ACTOR');
      const role = input.roleId ? await this.visibleRole(tx, input.roleId) : null;
      if (role) this.assertWithinActor(actor, await this.rolePermissionKeys(tx, role.id));
      const demoting = (role && role.id !== m.roleId) || input.status === 'DESACTIVADO';
      if (demoting && (await this.isLastOwner(tx, userId))) {
        throw conflict('LAST_OWNER', 'Es el último Dueño activo de la empresa: asigna antes otro Dueño');
      }
      const updated = await tx.membership.update({
        where: { id: m.id },
        data: { ...(role ? { roleId: role.id } : {}), ...(input.status ? { status: input.status } : {}) },
        include: { role: { select: { name: true } } },
      });
      // Una invitación pendiente devolvería el rol o el acceso de antes, y un enlace
      // de recuperación daría a quien lo tenga el rol nuevo.
      const user = (await this.memberUsers(tx)).find((u) => u.id === userId);
      if (user) await this.revokeInvitations(tx, { email: { equals: user.email, mode: 'insensitive' } });
      await this.voidLinksOf(tx, [userId]);
      if (demoting) await this.voidPreparedBy(tx, [userId]);
      if (input.status === 'DESACTIVADO') await this.auth.revokeSessions(userId, tx);
      const view = (x: typeof m) => ({ userId: x.userId, roleId: x.roleId, roleName: x.role.name, status: x.status });
      this.db.describe({ entityType: 'membership', entityId: m.id, before: view(m), after: view(updated) });
      return view(updated);
    });
  }

  // ---------- Roles ----------
  async listRoles(ctx: RequestCtx) {
    const roles = await this.db.run(tenantOf(ctx), (tx) =>
      tx.role.findMany({
        where: { archivedAt: null },
        include: { permissions: { include: { permission: { select: { key: true } } } }, _count: { select: { memberships: true } } },
        orderBy: [{ isTemplate: 'desc' }, { name: 'asc' }],
      }),
    );
    return roles.map((r) => ({
      id: r.id,
      key: r.key,
      name: r.name,
      isTemplate: r.isTemplate || r.tenantId === null,
      permissions: order(r.permissions.map((p) => p.permission.key)),
      memberCount: r._count.memberships,
    }));
  }

  private async permissionIds(tx: TenantTx, keys: string[]) {
    const rows = await tx.permission.findMany({ where: { key: { in: keys } }, select: { id: true, key: true } });
    if (rows.length !== new Set(keys).size) throw unprocessable('PERMISSION_UNKNOWN', 'Hay permisos que no existen');
    return rows.map((r) => r.id);
  }

  private async editableRole(ctx: RequestCtx, tx: TenantTx, id: string) {
    assertUuid(id);
    const role = await tx.role.findFirst({ where: { id, archivedAt: null }, include: { permissions: { include: { permission: { select: { key: true } } } } } });
    if (!role) throw notFound('El rol no existe');
    if (role.isTemplate || role.tenantId === null) throw unprocessable('ROLE_TEMPLATE_READONLY', 'Los roles plantilla son de solo lectura');
    if (role.id === ctx.roleId) throw forbidden('OWN_ROLE', 'No puedes cambiar el rol que tienes asignado');
    this.assertWithinActor(ctx, role.permissions.map((p) => p.permission.key));
    return role;
  }

  async createRole(ctx: RequestCtx, input: z.infer<typeof CreateRoleSchema>) {
    const tenantId = tenantOf(ctx);
    return this.write(ctx, 'roles.gestionar', async (tx, actor) => {
      this.assertWithinActor(actor, input.permissions);
      const ids = await this.permissionIds(tx, input.permissions);
      const base = slugify(input.name);
      const taken = new Set((await tx.role.findMany({ where: { key: { startsWith: base } }, select: { key: true } })).map((r) => r.key));
      await this.assertNameFree(tx, input.name);
      let key = base;
      for (let i = 2; taken.has(key); i++) key = `${base}-${i}`;
      const role = await tx.role.create({
        data: { tenantId, key, name: input.name, isTemplate: false, permissions: { create: ids.map((permissionId) => ({ permissionId })) } },
      });
      const view = { id: role.id, key, name: role.name, isTemplate: false, permissions: order(input.permissions), memberCount: 0 };
      this.db.describe({ entityType: 'role', entityId: role.id, before: null, after: view });
      return view;
    });
  }

  private async assertNameFree(tx: TenantTx, name: string, ownId?: string) {
    const taken = await tx.role.count({ where: { name: { equals: name, mode: 'insensitive' }, archivedAt: null, ...(ownId ? { id: { not: ownId } } : {}) } });
    if (taken > 0) throw conflict('ROLE_EXISTS', 'Ya hay un rol con ese nombre');
  }

  async updateRole(ctx: RequestCtx, id: string, input: z.infer<typeof UpdateRoleSchema>) {
    return this.write(ctx, 'roles.gestionar', async (tx, actor) => {
      const role = await this.editableRole(actor, tx, id);
      const before = { name: role.name, permissions: order(role.permissions.map((p) => p.permission.key)) };
      if (input.name) await this.assertNameFree(tx, input.name, id);
      if (input.name) await tx.role.update({ where: { id }, data: { name: input.name } });
      if (input.permissions) {
        this.assertWithinActor(actor, input.permissions);
        const ids = await this.permissionIds(tx, input.permissions);
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
        await tx.rolePermission.createMany({ data: ids.map((permissionId) => ({ roleId: id, permissionId })) });
        await this.voidAfterRoleChange(tx, id, before.permissions, input.permissions);
      }
      const after = { name: input.name ?? role.name, permissions: input.permissions ? order(input.permissions) : before.permissions };
      this.db.describe({ entityType: 'role', entityId: id, before, after });
      const memberCount = await tx.membership.count({ where: { roleId: id, archivedAt: null } });
      return { id, key: role.key, isTemplate: false, memberCount, ...after };
    });
  }

  /** Un rol que cambia cambia a sus miembros: lo preparado con el alcance de antes deja de valer. */
  private async voidAfterRoleChange(tx: TenantTx, roleId: string, before: string[], after: string[]) {
    const members = (await tx.membership.findMany({ where: { roleId, archivedAt: null }, select: { userId: true } })).map((m) => m.userId);
    if (after.some((k) => !before.includes(k))) {
      await this.revokeInvitations(tx, { roleId });
      await this.voidLinksOf(tx, members);
    }
    if (before.some((k) => !after.includes(k))) await this.voidPreparedBy(tx, members);
  }

  async deleteRole(ctx: RequestCtx, id: string) {
    return this.write(ctx, 'roles.gestionar', async (tx, actor) => {
      const role = await this.editableRole(actor, tx, id);
      const inUse =
        (await tx.membership.count({ where: { roleId: id, archivedAt: null } })) +
        (await tx.invitation.count({ where: { ...LIVE_INVITATION(), roleId: id } }));
      if (inUse > 0) throw conflict('ROLE_IN_USE', 'El rol está asignado: cambia antes el rol de esas personas');
      await tx.role.update({ where: { id }, data: { archivedAt: new Date() } });
      this.db.describe({ entityType: 'role', entityId: id, before: { name: role.name, archivedAt: null }, after: { archived: true } });
      return { ok: true as const };
    });
  }

  // ---------- Permisos ----------
  async listPermissions(ctx: RequestCtx) {
    const rows = await this.db.run(tenantOf(ctx), (tx) =>
      tx.permission.findMany({ where: { archivedAt: null }, select: { key: true, description: true, risk: true } }),
    );
    const index = new Map<string, number>(PERMISSION_REGISTRY.map((p, i) => [p.key, i]));
    // Solo las claves del registro (una fila suelta en la tabla no da permisos en la API).
    return rows.filter((r) => index.has(r.key)).sort((a, b) => index.get(a.key)! - index.get(b.key)!);
  }
}
