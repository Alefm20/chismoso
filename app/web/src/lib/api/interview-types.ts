// Tipos de B5 (agenda de entrevistas, REQ-069). La API no documenta los
// esquemas de respuesta (solo los de petición): reflejan el modelo Prisma
// serializado a JSON (fechas -> string). Validación y límites alineados con
// findwork-api/src/interviews/interviews.schemas.ts.

import { formatDateTime } from "./send-types"

export type InterviewType = "VIDEO" | "PHONE" | "ONSITE" | "OTHER"
export type InterviewStatus = "SCHEDULED" | "DONE" | "CANCELLED"
export type InterviewWarning = "MISSING_MEETING_URL" | "MISSING_ADDRESS"
export type ProposalStatus = "PENDING" | "CONFIRMED" | "DISCARDED"

export const INTERVIEW_TYPE_LABEL: Record<InterviewType, string> = {
  VIDEO: "Videollamada",
  PHONE: "Teléfono",
  ONSITE: "Presencial",
  OTHER: "Otro",
}
export const INTERVIEW_STATUS_LABEL: Record<InterviewStatus, string> = {
  SCHEDULED: "Programada",
  DONE: "Hecha",
  CANCELLED: "Cancelada",
}
export const WARNING_TEXT: Record<InterviewWarning, string> = {
  MISSING_MEETING_URL: "Falta el enlace de la videollamada. Puedes guardarla igualmente, pero añádelo cuando lo tengas.",
  MISSING_ADDRESS: "Falta la dirección. Puedes guardarla igualmente, pero añádela cuando la tengas.",
}

export interface Interview {
  id: string
  applicationId: string
  startsAt: string
  timeZone: string
  durationMin: number
  type: InterviewType
  meetingUrl: string | null
  address: string | null
  interviewerName: string | null
  interviewerRole: string | null
  interviewerEmail: string | null
  round: string | null
  notes: string | null
  prepNotes: string | null
  status: InterviewStatus
  icsSequence: number
  icsDownloadedSequence: number | null
  createdAt: string
  updatedAt: string
  application: {
    id: string
    stage: string
    companyId: string | null
    companyName: string | null
    jobTitle: string | null
  }
  // Solo en GET /interviews/:id y respuestas de escritura.
  warnings?: InterviewWarning[]
}

export interface InterviewProposal {
  id: string
  status: ProposalStatus
  gmailMessageId: string
  companyId: string | null
  suggestedApplicationId: string | null
  interviewId: string | null
  startsAt: string | null
  timeZone: string | null
  durationMin: number | null
  type: InterviewType | null
  meetingUrl: string | null
  address: string | null
  interviewerName: string | null
  interviewerEmail: string | null
  subject: string | null
  evidence: string | null
  createdAt: string
}

// GET /interviews/:id/prep: cada bloque lleva su procedencia (AC7).
export interface PrepBlock<T> {
  source: string
  data: T
}
export interface InterviewPrep {
  interviewId: string
  company: PrepBlock<Record<string, unknown>> | null
  enrichment: PrepBlock<{ finishedAt: string | null; result: unknown }> | null
  job: PrepBlock<Record<string, unknown>> | null
  application: PrepBlock<{ id: string; stage: string; createdAt: string }>
  // B2: el CV que de verdad salió (artefacto del intento SENT); ausente en respuestas antiguas.
  sentResume?: PrepBlock<{
    attemptId: string
    sentAt: string
    artifactId: string
    kind: string
    version: number
    sha256: string
    filename: string | null
    downloadPath: string
    applicationPath: string
  }> | null
  resume: PrepBlock<Record<string, unknown>> | null
  mailThread: PrepBlock<{ subject: string | null; sentAt: string; direction: string }[]>
  notes: PrepBlock<{ notes: string | null; prepNotes: string | null }>
}

export interface ThankYouChannel {
  id: string
  type: string
  value: string
  personName: string | null
  role: string | null
}

export function interviewWarnings(i: {
  type: InterviewType
  meetingUrl?: string | null
  address?: string | null
}): InterviewWarning[] {
  if (i.type === "VIDEO" && !i.meetingUrl) return ["MISSING_MEETING_URL"]
  if (i.type === "ONSITE" && !i.address) return ["MISSING_ADDRESS"]
  return []
}

export function interviewTitle(i: Pick<Interview, "application">): string {
  const { companyName, jobTitle } = i.application
  return [companyName, jobTitle].filter(Boolean).join(" · ") || "Entrevista"
}

// ---- Zonas horarias -------------------------------------------------------

export { isIanaZone, zonedToIso, isoToLocalInput } from "@/lib/date"
import { isIanaZone, zonedToIso } from "@/lib/date"

// Hora en la zona de la persona y, si difiere, también en la de la entrevista (AC3).
export function formatInterviewTimes(
  iso: string,
  personZone: string | undefined,
  interviewZone: string,
): { person: string; other: string | null } {
  const person = formatDateTime(iso, personZone)
  if (!personZone || personZone === interviewZone) return { person, other: null }
  return { person, other: `${formatDateTime(iso, interviewZone)} (${interviewZone})` }
}

// ---- Formulario -----------------------------------------------------------

export interface InterviewFormValues {
  applicationId: string
  type: InterviewType
  startLocal: string
  timeZone: string
  durationMin: string
  meetingUrl: string
  address: string
  interviewerName: string
  interviewerRole: string
  interviewerEmail: string
  round: string
  notes: string
}

export type InterviewFormErrors = Partial<Record<keyof InterviewFormValues, string>>

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function isHttpUrl(v: string): boolean {
  try {
    const u = new URL(v)
    return u.protocol === "http:" || u.protocol === "https:"
  } catch {
    return false
  }
}

const MAX: Partial<Record<keyof InterviewFormValues, number>> = {
  address: 500,
  interviewerName: 200,
  interviewerRole: 200,
  round: 200,
  notes: 5000,
  meetingUrl: 2000,
  interviewerEmail: 320,
}

export function validateInterviewForm(
  v: InterviewFormValues,
  opts: { requireApplication: boolean; onlyNotes?: boolean },
): InterviewFormErrors {
  const e: InterviewFormErrors = {}
  for (const [k, max] of Object.entries(MAX) as [keyof InterviewFormValues, number][]) {
    if (opts.onlyNotes && k !== "notes") continue
    if (v[k].trim().length > max) e[k] = `Máximo ${max} caracteres`
  }
  if (opts.onlyNotes) return e
  if (opts.requireApplication && !v.applicationId) e.applicationId = "Elige la candidatura"
  if (!v.startLocal) e.startLocal = "Indica fecha y hora"
  if (!isIanaZone(v.timeZone)) e.timeZone = "Zona IANA no válida (p. ej. Europe/Madrid)"
  if (v.startLocal && isIanaZone(v.timeZone) && !zonedToIso(v.startLocal, v.timeZone)) e.startLocal = "Fecha u hora no válidas"
  const dur = Number(v.durationMin)
  if (!v.durationMin.trim() || !Number.isInteger(dur) || dur < 5 || dur > 720) e.durationMin = "Duración entera entre 5 y 720 minutos"
  if (!e.meetingUrl && v.meetingUrl.trim() && !isHttpUrl(v.meetingUrl.trim())) e.meetingUrl = "Enlace no válido (incluye https://)"
  if (!e.interviewerEmail && v.interviewerEmail.trim() && !EMAIL_RE.test(v.interviewerEmail.trim())) e.interviewerEmail = "Email no válido"
  return e
}

// Cuerpo para la API. En edición, los vacíos van como null para poder borrar.
export function formToBody(v: InterviewFormValues, mode: "create" | "edit"): Record<string, unknown> {
  const opt = (s: string) => (s.trim() ? s.trim() : mode === "edit" ? null : undefined)
  const body: Record<string, unknown> = {
    startsAt: zonedToIso(v.startLocal, v.timeZone),
    timeZone: v.timeZone.trim(),
    durationMin: Number(v.durationMin),
    type: v.type,
    meetingUrl: opt(v.meetingUrl),
    address: opt(v.address),
    interviewerName: opt(v.interviewerName),
    interviewerRole: opt(v.interviewerRole),
    interviewerEmail: opt(v.interviewerEmail),
    round: opt(v.round),
    notes: opt(v.notes),
  }
  for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k]
  if (mode === "create") body.applicationId = v.applicationId
  return body
}

export const OTHER_COMPANY_HINT = "allowOtherCompany"
