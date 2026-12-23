"use server"
// Usuarios, roles y auditoría. La API comprueba la sesión, el permiso y los datos.

import { getApi, unwrap } from "@/lib/api/client"
import type { AuditFilters, OneTimeLink } from "@/lib/api/access-types"
import type { ActionResult } from "@/lib/api/api-errors"
import type { Permission } from "@/lib/session/permission-keys"
import { attempt } from "./result"
import { INVALID_PARAMS, isUuid } from "./validation"

const invalid = { data: null, error: INVALID_PARAMS, status: 400 } as const

export async function listUsers() {
  return attempt(async () => unwrap(await (await getApi()).GET("/users")))
}

export async function inviteUser(input: { email: string; roleId: string }): Promise<ActionResult<OneTimeLink>> {
  return attempt(async () => {
    const { link, expiresAt } = unwrap(await (await getApi()).POST("/users/invitations", { body: { email: input?.email, roleId: input?.roleId } }))
    return { link, expiresAt }
  })
}

export async function cancelInvitation(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(async () => unwrap(await (await getApi()).DELETE("/users/invitations/{id}", { params: { path: { id } } })))
}

export async function updateUser(id: string, change: { roleId?: string; status?: "ACTIVO" | "DESACTIVADO" }) {
  if (!isUuid(id)) return invalid
  return attempt(async () => unwrap(await (await getApi()).PATCH("/users/{id}", { params: { path: { id } }, body: change })))
}

export async function createResetLink(id: string): Promise<ActionResult<OneTimeLink>> {
  if (!isUuid(id)) return invalid
  return attempt(async () => unwrap(await (await getApi()).POST("/users/{id}/password-reset", { params: { path: { id } } })))
}

export async function listRoles() {
  return attempt(async () => unwrap(await (await getApi()).GET("/roles")))
}

export async function listPermissions() {
  return attempt(async () => unwrap(await (await getApi()).GET("/permissions")))
}

export async function createRole(input: { name: string; permissions: Permission[] }) {
  return attempt(async () => unwrap(await (await getApi()).POST("/roles", { body: input })))
}

export async function updateRole(id: string, change: { name?: string; permissions?: Permission[] }) {
  if (!isUuid(id)) return invalid
  return attempt(async () => unwrap(await (await getApi()).PATCH("/roles/{id}", { params: { path: { id } }, body: change })))
}

export async function archiveRole(id: string) {
  if (!isUuid(id)) return invalid
  return attempt(async () => unwrap(await (await getApi()).DELETE("/roles/{id}", { params: { path: { id } } })))
}

export async function listAudit(filters: AuditFilters) {
  return attempt(async () => unwrap(await (await getApi()).GET("/audit", { params: { query: filters } })))
}
