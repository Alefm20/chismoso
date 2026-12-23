import type { MailFilter, MailSentVia } from "@/lib/api/mail-types"

// Estado de la bandeja en la URL: ?contact=&message=&filter=all|unread|pending&q=
export interface MailSearch {
  contact?: string
  message?: string
  filter: MailFilter
  q?: string
}

const FILTERS: readonly MailFilter[] = ["all", "unread", "pending"]

export const filterLabel: Record<MailFilter, string> = {
  all: "Todos",
  unread: "No leídos",
  pending: "Pendientes de aprobar",
}

export const sentViaLabel: Record<MailSentVia, string> = {
  BACKEND: "Backend",
  MCP: "MCP",
  MANUAL_GMAIL: "Gmail",
}

type RawParams = Record<string, string | string[] | undefined>

function first(value: string | string[] | undefined) {
  const v = Array.isArray(value) ? value[0] : value
  return v && v.trim() ? v.trim() : undefined
}

export function parseMailSearchParams(params: RawParams): MailSearch {
  const filter = first(params.filter)
  return {
    contact: first(params.contact),
    message: first(params.message),
    filter: FILTERS.includes(filter as MailFilter) ? (filter as MailFilter) : "all",
    q: first(params.q)?.slice(0, 200),
  }
}

// Construye la URL de /communications aplicando un parche; los valores
// undefined se eliminan y el filtro por defecto ("all") no se escribe.
export function mailHref(current: MailSearch, patch: Partial<MailSearch>): string {
  const next = { ...current, ...patch }
  const params = new URLSearchParams()
  if (next.contact) params.set("contact", next.contact)
  if (next.message) params.set("message", next.message)
  if (next.filter && next.filter !== "all") params.set("filter", next.filter)
  if (next.q) params.set("q", next.q)
  const qs = params.toString()
  return qs ? `/communications?${qs}` : "/communications"
}

const rtf = new Intl.RelativeTimeFormat("es", { numeric: "auto" })
const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 365 * 24 * 3600],
  ["month", 30 * 24 * 3600],
  ["week", 7 * 24 * 3600],
  ["day", 24 * 3600],
  ["hour", 3600],
  ["minute", 60],
]

export function relativeDate(iso: string, now: number = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000)
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return rtf.format(Math.round(seconds / size), unit)
  }
  return "ahora"
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" })
}

// Navegación con flechas entre los enlaces/botones de una lista (roving
// focus simple): ArrowUp/ArrowDown/Home/End mueven el foco.
export function handleListKeyDown(event: React.KeyboardEvent<HTMLElement>) {
  const keys = ["ArrowDown", "ArrowUp", "Home", "End"]
  if (!keys.includes(event.key)) return
  const items = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>("[data-list-item]"),
  )
  if (items.length === 0) return
  const index = items.indexOf(document.activeElement as HTMLElement)
  let next = index
  if (event.key === "ArrowDown") next = Math.min(items.length - 1, index + 1)
  if (event.key === "ArrowUp") next = Math.max(0, index - 1)
  if (event.key === "Home") next = 0
  if (event.key === "End") next = items.length - 1
  event.preventDefault()
  items[next]?.focus()
}
