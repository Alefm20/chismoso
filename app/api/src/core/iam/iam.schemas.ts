// Contratos (Zod -> OpenAPI) de me, empresa, usuarios, roles y permisos.
import { z } from 'zod';
import { Password, UserTenantSchema } from '../auth/auth.controller.js';
import { PERMISSION_KEYS } from '../auth/permission-registry.js';

const PermissionKeySchema = z.enum(PERMISSION_KEYS as [string, ...string[]]);

export const MeSchema = z.object({
  user: z.object({ id: z.string(), email: z.string(), name: z.string().nullable() }),
  tenants: z.array(UserTenantSchema),
  activeTenantId: z.string().nullable(),
  role: z.object({ id: z.string(), key: z.string(), name: z.string() }).nullable(),
  permissions: z.array(z.string()),
});

export const ChangePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(200), newPassword: Password, ip: z.string().max(64).optional() })
  .strict();
export const PasswordChangedSchema = z.object({ ok: z.literal(true), sessionVersion: z.number().int() });

export const TenantSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  isPrincipal: z.boolean(),
  baseCurrency: z.string(),
  timezone: z.string(),
  country: z.string(),
});
export const UpdateTenantSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    baseCurrency: z.string().regex(/^[A-Z]{3}$/, 'Código ISO de 3 letras').optional(),
    timezone: z.string().min(3).max(64).optional(),
    country: z.string().regex(/^[A-Z]{2}$/, 'Código ISO de 2 letras').optional(),
  })
  .strict();

export const MemberSchema = z.object({
  userId: z.string(),
  email: z.string(),
  name: z.string().nullable(),
  status: z.enum(['INVITADO', 'ACTIVO', 'DESACTIVADO']),
  roleId: z.string(),
  roleName: z.string(),
});
export const PendingInvitationSchema = z.object({
  id: z.string(),
  email: z.string(),
  roleId: z.string(),
  roleName: z.string(),
  expiresAt: z.string(),
});
/** Con el enlace: se muestra una vez, al crearlo, a quien gestiona usuarios. */
export const CreatedInvitationSchema = PendingInvitationSchema.extend({ link: z.string() });
export const PasswordResetLinkSchema = z.object({ link: z.string(), expiresAt: z.string() });
export const UsersSchema = z.object({ members: z.array(MemberSchema), invitations: z.array(PendingInvitationSchema) });
export const InviteSchema = z.object({
  email: z.email().max(254).transform((e) => e.trim().toLowerCase()),
  roleId: z.uuid(),
});
export const UpdateMemberSchema = z
  .object({ roleId: z.uuid().optional(), status: z.enum(['ACTIVO', 'DESACTIVADO']).optional() })
  .strict()
  .refine((v) => v.roleId !== undefined || v.status !== undefined, 'Indica roleId o status');

export const RoleSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  isTemplate: z.boolean(),
  permissions: z.array(z.string()),
  memberCount: z.number().int(),
});
export const RolesSchema = z.array(RoleSchema);
export const CreateRoleSchema = z.object({
  name: z.string().trim().min(2).max(60),
  permissions: z.array(PermissionKeySchema).max(100),
});
export const UpdateRoleSchema = z
  .object({ name: z.string().trim().min(2).max(60).optional(), permissions: z.array(PermissionKeySchema).max(100).optional() })
  .strict();

export const PermissionSchema = z.object({ key: z.string(), description: z.string(), risk: z.enum(['BAJO', 'MEDIO', 'ALTO']) });
export const PermissionsSchema = z.array(PermissionSchema);
export const OkSchema = z.object({ ok: z.literal(true) });
