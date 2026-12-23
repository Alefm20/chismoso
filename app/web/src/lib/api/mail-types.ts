// Bandeja de correo (DEC-048): los endpoints /mail/contacts y /mail/messages
// sí documentan su respuesta en OpenAPI, así que los tipos se derivan del
// esquema generado (npm run gen:api). /mail/status y /mail/oauth/start no la
// documentan: sus tipos se escriben a mano según mail-auth.service.ts.

import type { operations } from "./schema"

type Json<Op extends keyof operations, Code extends number = 200> =
  operations[Op]["responses"] extends Record<Code, { content: { "application/json": infer T } }>
    ? T
    : never

export type MailContactPage = Json<"MailboxController_listContacts">
export type MailContact = MailContactPage["items"][number]
export type MailContactDetail = Json<"MailboxController_getContact">
export type MailMessagePage = Json<"MailboxController_listMessages">
export type MailMessage = MailMessagePage["items"][number]
export type MailMessageDetail = Json<"MailboxController_getMessage">
export type MailSyncResult = Json<"MailboxController_sync">
export type MailSentVia = NonNullable<MailMessage["sentVia"]>
export type MailFilter = "all" | "unread" | "pending"

export interface MailStatus {
  connected: boolean
  email: string | null
  status: "CONNECTED" | "EXPIRED" | "REVOKED" | null
  expired: boolean
  configured: boolean
}

export interface MailOAuthStart {
  url: string
}
