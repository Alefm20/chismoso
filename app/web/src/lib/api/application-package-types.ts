// Paquete de una candidatura (B2): artefactos versionados, intentos de presentación y la
// vista previa del correo. Reflejan lo que serializa la API (fechas -> string).

export type ArtifactKind = "CV_PDF" | "CV_ATS_PDF" | "COVER_LETTER_PDF" | "COVER_LETTER_TEXT" | "COMMON_ANSWERS"

export interface ApplicationArtifact {
  id: string
  applicationId: string
  kind: ArtifactKind
  version: number
  sha256: string
  content: string | null
  storageKey: string | null
  filename: string | null
  provenance: Record<string, unknown> | null
  approvedAt: string | null
  createdAt: string
}

export type SubmissionChannel = "EMAIL" | "FORM"
export type SubmissionStatus = "PREPARED" | "SENT" | "PRESENTED" | "PRESENTED_UNVERIFIED" | "CONFIRMED" | "FAILED" | "SUPERSEDED"

export interface SubmissionAttempt {
  id: string
  applicationId: string
  channel: SubmissionChannel
  status: SubmissionStatus
  outreachDraftId: string | null
  gmailMessageId: string | null
  atsConfirmationMessageId: string | null
  evidence: Record<string, unknown> | null
  createdAt: string
  updatedAt: string
}

export const EMAIL_TEMPLATE_KEYS = ["executive", "tech", "corporate", "creative", "minimal"] as const
export type EmailTemplateKey = (typeof EMAIL_TEMPLATE_KEYS)[number]

export interface EmailTemplateInfo {
  key: EmailTemplateKey
  label: string
  version: number
  isDefault: boolean
}

export interface EmailPreview {
  draftId: string
  status: string
  templateKey: EmailTemplateKey
  templateVersion: number | null
  // Lo que el agente eligió para este puesto/empresa, con su motivo de una línea.
  suggested: { key: EmailTemplateKey; reason: string } | null
  subject: string
  html: string
  text: string
  attachment: { artifactId: string; sha256: string; filename: string } | null
  templates: EmailTemplateInfo[]
}

// S12: el correo realmente enviado de la candidatura (GET /applications/:id/email-sent), solo lectura.
export interface SentEmail {
  sent: true
  sentAt: string
  draftId: string | null
  recipient: string | null
  // false: el render de hoy no coincide con lo aprobado al enviar (plantilla o perfil cambiaron): solo se muestra el texto.
  reconstructed: boolean
  subject: string | null
  templateKey: string | null
  html: string | null
  text: string | null
  attachment: { artifactId: string; sha256: string; filename: string } | null
}

export const ARTIFACT_KIND_LABEL: Record<ArtifactKind, string> = {
  CV_PDF: "CV (PDF)",
  CV_ATS_PDF: "CV para ATS (PDF)",
  COVER_LETTER_PDF: "Carta de presentación (PDF)",
  COVER_LETTER_TEXT: "Carta de presentación (texto)",
  COMMON_ANSWERS: "Respuestas habituales",
}

export const ATTEMPT_STATUS_LABEL: Record<SubmissionStatus, string> = {
  PREPARED: "Preparado",
  SENT: "Enviado",
  PRESENTED: "Presentado (confirmado)",
  PRESENTED_UNVERIFIED: "Presentado, sin confirmación",
  CONFIRMED: "Confirmado por el ATS",
  FAILED: "Fallido",
  SUPERSEDED: "Sustituido",
}

export const CHANNEL_LABEL: Record<SubmissionChannel, string> = { EMAIL: "Correo", FORM: "Formulario" }

export const shortHash = (sha256: string) => sha256.slice(0, 12)

// Solo enlaces http(s) a la oferta: nunca un esquema que ejecute (javascript:, data:).
export function safeOfferUrl(raw: string | null | undefined): string | null {
  if (!raw) return null
  try {
    const u = new URL(raw)
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null
  } catch {
    return null
  }
}

// Un intento FORM se marca presentado solo si sigue PREPARED; el resto ya tiene estado.
export const canMarkPresented = (a: Pick<SubmissionAttempt, "channel" | "status">) => a.channel === "FORM" && a.status === "PREPARED"

// Canal por el que va ahora la candidatura: el del intento vivo (no sustituido) más reciente.
// null = aún sin preparar. Los intentos SUPERSEDED (canal abandonado) no cuentan.
export function currentChannel(attempts: Pick<SubmissionAttempt, "channel" | "status" | "createdAt">[]): SubmissionChannel | null {
  const live = attempts.filter((a) => a.status !== "SUPERSEDED").sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  return live[0]?.channel ?? null
}

// Cuándo salió el correo: el intento EMAIL enviado más reciente (la evidencia del envío), si lo hay.
export function emailSentAt(attempts: Pick<SubmissionAttempt, "channel" | "status" | "updatedAt">[]): string | null {
  const sent = attempts.filter((a) => a.channel === "EMAIL" && a.status === "SENT").sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  return sent[0]?.updatedAt ?? null
}
