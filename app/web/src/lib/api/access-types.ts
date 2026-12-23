import type { paths } from "./schema"

type Json<P extends keyof paths> = paths[P] extends { get: { responses: { 200: { content: { "application/json": infer R } } } } } ? R : never

export type UsersList = Json<"/users">
export type Member = UsersList["members"][number]
export type PendingInvitation = UsersList["invitations"][number]
export type Role = Json<"/roles">[number]
export type PermissionInfo = Json<"/permissions">[number]
export type AuditPage = Json<"/audit">
export type AuditEntry = AuditPage["items"][number]
export type AuditFilters = NonNullable<paths["/audit"]["get"]["parameters"]["query"]>
/** Enlace de un solo uso: la API lo da una vez y no se puede volver a pedir. */
export type OneTimeLink = { link: string; expiresAt: string }
