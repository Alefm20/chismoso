// Tipos y textos de la seguridad de envío (B1): límites, lista de no contactar
// y cola de envíos. La API no documenta respuestas en OpenAPI (DEC-027): reflejan
// lo que serializa Nest (fechas -> string).

export interface SendLimits {
  perDay: number
  domainCooldownDays: number
  unsubscribeLine: string
  // Zona de la persona (IANA) y zona del horario laboral del destinatario por defecto.
  timezone: string
  recipientDefaultTimezone: string
}

export type DoNotContactKind = "EMAIL" | "DOMAIN"
export type DoNotContactReason = "MANUAL" | "UNSUBSCRIBE" | "HARD_BOUNCE" | "GDPR_REQUEST"

export interface DoNotContactEntry {
  id: string
  kind: DoNotContactKind
  reason: DoNotContactReason
  note: string | null
  // DEC-101: valor completo, sin enmascarar.
  value: string
  createdBy: "PERSON" | "AGENT" | "SYSTEM"
  createdAt: string
}

export const DNC_REASON_LABEL: Record<DoNotContactReason, string> = {
  MANUAL: "Manual",
  UNSUBSCRIBE: "Baja (BAJA / unsubscribe)",
  HARD_BOUNCE: "Rebote permanente",
  GDPR_REQUEST: "Petición RGPD",
}

export const DNC_KIND_LABEL: Record<DoNotContactKind, string> = {
  EMAIL: "Email",
  DOMAIN: "Dominio",
}

export type QueuedSendStatus = "QUEUED" | "SENT" | "CANCELLED" | "UNKNOWN_OUTCOME"

export interface QueuedSendView {
  id: string
  draftId: string
  status: QueuedSendStatus
  notBefore: string
  queuedAt: string
  reason: string
  attempts: number
  cancelReason: string | null
  lastError: string | null
  subject: string
  recipient: string
  // Solo UNKNOWN_OUTCOME: intento a resolver con «Salió» / «No salió».
  attemptId: string | null
}

// Respuesta 202 de POST /communications/send/:draftId.
export interface QueuedSendResult {
  status: "QUEUED"
  queueId: string
  queuedUntil: string
  reason: string
}

// Por qué se encoló un envío (reason de la fila) o por qué se canceló (cancelReason).
const QUEUE_TEXT: Record<string, string> = {
  rate_limited_daily: "límite diario de primeros contactos",
  rate_limited_domain: "ya se escribió hace poco a ese dominio",
  provider_error: "Gmail falló; se reintenta solo",
  cancelled_by_person: "cancelado por ti",
  kill_switch: "parada de emergencia activa",
  no_valid_approval: "la aprobación caducó o ya no es válida",
  approval_already_used: "la aprobación ya se había usado",
  content_changed: "el borrador cambió después de aprobarlo",
  approval_outdated: "la aprobación es anterior al vínculo con la dirección",
  recipient_changed: "la dirección del destinatario cambió después de aprobar",
  do_not_contact: "el destinatario está en la lista de no contactar",
  missing_unsubscribe_line: "faltaba la línea de baja",
  offer_outdated: "la oferta está desactualizada",
  offer_closed: "la oferta está cerrada o duplicada",
  already_sent: "ya se había enviado un correo igual",
  application_already_sent: "la candidatura ya se había enviado por correo",
  mail_account_not_connected: "la cuenta de correo no está conectada",
  queue_cap_exceeded: "pasaron 72 h en cola: vuelve a aprobar el borrador",
  sent_via_other_path: "el correo se envió por otra vía",
  retries_exhausted: "se agotaron los reintentos con Gmail",
}

export function queueReasonText(reason: string | null | undefined): string {
  if (!reason) return "—"
  return QUEUE_TEXT[reason] ?? reason.replaceAll("_", " ")
}

// «sábado, 5 de diciembre, 09:00 (CET)». Zona explícita: SSR y navegador pintan igual.
export function formatSendTime(iso: string, timeZone: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const safeZone = isValidTimeZone(timeZone) ? timeZone : "Europe/Madrid"
  return new Intl.DateTimeFormat("es-ES", {
    timeZone: safeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(date)
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("es-ES", { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export function queuedLabel(notBefore: string, timeZone: string): string {
  return `En cola · sale el ${formatSendTime(notBefore, timeZone)}`
}

// Validación del formulario de límites (espeja sendLimitsSchema de la API).
export function validateSendLimits(v: {
  perDay: string
  domainCooldownDays: string
  unsubscribeLine: string
  timezone: string
  recipientDefaultTimezone: string
}): Partial<Record<keyof SendLimits, string>> {
  const errors: Partial<Record<keyof SendLimits, string>> = {}
  const int = (raw: string) => (/^\d+$/.test(raw.trim()) ? Number(raw.trim()) : null)
  const perDay = int(v.perDay)
  if (perDay === null || perDay < 1 || perDay > 500) errors.perDay = "Entre 1 y 500."
  const cooldown = int(v.domainCooldownDays)
  if (cooldown === null || cooldown > 60) errors.domainCooldownDays = "Entre 0 y 60 días."
  const line = v.unsubscribeLine.trim()
  if (line.length < 1 || line.length > 500) errors.unsubscribeLine = "Entre 1 y 500 caracteres."
  if (!isValidTimeZone(v.timezone.trim())) errors.timezone = "Zona horaria desconocida (p. ej. America/Caracas)."
  if (!isValidTimeZone(v.recipientDefaultTimezone.trim())) {
    errors.recipientDefaultTimezone = "Zona horaria desconocida (p. ej. Europe/Madrid)."
  }
  return errors
}

// Intento de envío con resultado desconocido de un borrador: el SEND_ATTEMPT
// más reciente aún reservado (`detail.reserved === true`). Sale de
// GET /communications/{draftId}/events, así sigue disponible tras recargar.
export function pendingAttemptId(
  events: { id: string; type: string; detail: Record<string, unknown> | null; occurredAt: string }[],
): string | null {
  const pending = events
    .filter((e) => e.type === "SEND_ATTEMPT" && e.detail?.reserved === true)
    .sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))
  return pending[0]?.id ?? null
}

function safeZone(timeZone?: string): string {
  return timeZone && isValidTimeZone(timeZone) ? timeZone : "Europe/Madrid"
}

// Fecha y hora en la zona de la persona (sendLimits.timezone), igual en servidor y navegador.
export function formatDateTime(iso: string, timeZone?: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return new Intl.DateTimeFormat("es-ES", { timeZone: safeZone(timeZone), dateStyle: "medium", timeStyle: "short" }).format(d)
}

export function formatDate(iso: string, timeZone?: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return iso
  return new Intl.DateTimeFormat("es-ES", { timeZone: safeZone(timeZone), dateStyle: "medium" }).format(d)
}
