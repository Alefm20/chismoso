import type { TenantTx } from '../prisma/prisma.service.js';
import type { ClientName } from './client-key.guard.js';
import { PLUGIN_DENIED_PERMISSIONS } from './permission-registry.js';

/** Rol y permisos que tiene ahora mismo en la base, ya sin los vetados al plugin. */
export async function loadRole(tx: TenantTx, roleId: string, client: ClientName) {
  const role = await tx.role.findFirst({
    where: { id: roleId, archivedAt: null },
    select: { key: true, tenantId: true, permissions: { select: { permission: { select: { key: true } } } } },
  });
  const keys = role?.permissions.map((p) => p.permission.key) ?? [];
  return {
    // El plugin actúa por la persona, pero nunca con estos permisos.
    permissions: new Set(client === 'plugin' ? keys.filter((k) => !PLUGIN_DENIED_PERMISSIONS.has(k)) : keys),
    isOwner: role?.tenantId === null && role.key === 'dueno',
  };
}
