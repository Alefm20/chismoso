// Cómo se dicen en pantalla los estados, los motivos y los fallos de la recogida. Un código que no
// esté aquí (de una API más nueva) sale con el texto de la API, o sin explicación, nunca en bruto.
import type { CollectionChannel, Run } from "@/lib/api/collection-types"
import { Badge } from "@/components/ui/badge"

type Health = CollectionChannel["health"]
const WARNING = "border-transparent bg-amber-500/15 text-amber-700 dark:text-amber-300"

const HEALTH = {
  OK: { label: "Se lee bien", hint: "La última lectura encontró lo esperado." },
  DEGRADADO: { label: "Se lee con fallos", hint: "Se leen los productos, pero a bastantes les falta el precio." },
  ROTO: { label: "No se puede leer", hint: "La última lectura no encontró productos, o muchos menos de lo habitual. Las ofertas guardadas no se dan por agotadas." },
} as const

export const healthHint = (health: Health) => (health ? HEALTH[health].hint : "Se sabrá con la primera lectura.")

/** Cómo está la lectura de un canal. */
export function ChannelHealth({ health }: { health: Health }) {
  if (!health) return <Badge variant="outline">Sin comprobar</Badge>
  return (
    <Badge variant={health === "ROTO" ? "destructive" : "outline"} className={health === "DEGRADADO" ? WARNING : undefined}>
      {HEALTH[health].label}
    </Badge>
  )
}

/** Los demás se anotan a mano o se importan: no hay web que leer. */
export const isReadable = (c: Pick<CollectionChannel, "type">) => c.type === "COMPETIDOR" || c.type === "COMPRAVENTA"

const CHANNEL_STATUS: Record<string, string> = {
  BORRADOR: "Sin terminar de configurar",
  ANALIZANDO: "Analizando la web",
  PENDIENTE: "Falta aprobar cómo se lee",
  ACTIVO: "Activo",
  PAUSADO: "En pausa",
  CON_ERROR: "Activo, con fallos",
  ARCHIVADO: "Archivado",
}
export const channelStatus = (c: Pick<CollectionChannel, "type" | "status">) => (isReadable(c) ? (CHANNEL_STATUS[c.status] ?? "Desconocido") : "Se anota a mano")

export const CHANNEL_TYPE: Record<string, string> = { COMPETIDOR: "Web de una competencia", COMPRAVENTA: "Sitio de compraventa", MANUAL: "Anotado a mano", IMPORTACION: "Importado de un archivo" }

export const hourText = (hour: number) => `${String(hour).padStart(2, "0")}:00`
export const HOUR_OPTIONS = Array.from({ length: 24 }, (_, h) => ({ value: String(h), label: hourText(h) }))

// ---------- Lecturas ----------
type RunState = Pick<Run, "status" | "queued">
export function runStatus({ status, queued }: RunState): string {
  if (status === "EN_CURSO") return queued ? "En espera" : "Leyendo"
  return { COMPLETADA: "Terminada", FALLIDA: "Falló", CANCELADA: "Cancelada" }[status]
}
export function RunStatusBadge({ run }: { run: RunState }) {
  return <Badge variant={run.status === "FALLIDA" ? "destructive" : run.status === "COMPLETADA" ? "secondary" : "outline"}>{runStatus(run)}</Badge>
}
export const RUN_STATUS_OPTIONS = [
  { value: "EN_CURSO", label: "En marcha" },
  { value: "COMPLETADA", label: "Terminadas" },
  { value: "FALLIDA", label: "Fallidas" },
  { value: "CANCELADA", label: "Canceladas" },
]

const STOP_REASON: Record<string, string> = {
  COMPLETED: "Llegó hasta el final.",
  MAX_PAGES: "Paró al llegar al máximo de páginas de la receta: puede faltar algo.",
  MAX_MINUTES: "Paró al llegar al tiempo máximo de la receta: puede faltar algo.",
  ABORTED: "Se detuvo antes de terminar.",
  BLOCKED: "La web no dejó seguir leyendo.",
  SITE_DOWN: "La web dejó de responder.",
  UNAVAILABLE: "El lector con navegador no estaba disponible.",
}
export const stopReasonText = (reason: string) => STOP_REASON[reason] ?? "Se detuvo antes de terminar."

const ABSENCE_REASON: Record<string, string> = {
  INCOMPLETE: "La lectura no fue completa, así que lo que falta no cuenta como agotado.",
  OFF_SITE: "Algunos productos llevan a otro sitio, así que lo que falta no cuenta como agotado.",
  NO_PREVIOUS: "Todavía no hay otra lectura con la que comparar.",
  FEWER_ITEMS: "Salieron muchos menos productos de lo habitual: parece un fallo de lectura y no se da nada por agotado.",
}
export function absencesText({ counted, reason, absent, retired }: NonNullable<Run["summary"]>["absences"]): string {
  if (!counted) return (reason && ABSENCE_REASON[reason]) || "No se sacó ninguna conclusión de lo que falta."
  if (absent === 0 && retired === 0) return "Se vieron todas las ofertas conocidas."
  return `Ofertas que no se vieron: ${absent}. Dadas por no disponibles tras tres lecturas sin verse: ${retired}.`
}

/** Qué significa o qué se puede hacer con cada fallo; el texto del fallo lo pone la API. */
const ERROR_HINT: Record<string, string> = {
  UNAVAILABLE: "Es un fallo nuestro, no de la web. Avisa a quien administra Chismoso.",
  ROBOTS: "La web pide que no la lean programas, y se respeta. Sus precios se pueden anotar a mano.",
  BLOCKED: "No se insiste: se vuelve a probar mañana.",
  READ_FAILED: "Puede ser algo pasajero. Si se repite, comprueba que la web se abre en tu navegador.",
  PARSE: "La web puede haber cambiado. Si se repite, hay que revisar cómo se lee.",
  NO_ITEMS: "La web puede haber cambiado de diseño. Si se repite, hay que revisar cómo se lee.",
  INCOMPLETE_ITEM: "Ese producto no se guarda.",
  NO_ID: "Sin algo que lo distinga no se puede seguir su precio: no se guarda.",
  BAD_SKU: "Ese producto no se guarda.",
  ID_CONFLICT: "No se sabe cuál es el bueno: no se guarda ninguno.",
  URL_MISMATCH: "Ese producto no se guarda.",
  TOO_MANY_SKIPPED: "La web puede haber cambiado: hay que revisar cómo se lee.",
  MIN_ITEMS: "La web puede haber cambiado: hay que revisar cómo se lee.",
  TIMEOUT: "Puede ser que la web vaya lenta. Prueba otra vez más tarde.",
  CRASHED: "Si se repite, avisa a quien administra Chismoso.",
  TOO_BIG: "Si se repite, avisa a quien administra Chismoso.",
  BAD_OUTPUT: "Si se repite, avisa a quien administra Chismoso.",
  INTERNAL: "Es un fallo nuestro, no de la web. Si se repite, avisa a quien administra Chismoso.",
  INTERRUPTED: "No hace falta hacer nada: puedes volver a leer ahora o esperar a la próxima.",
  RECIPE_INVALID: "Hay que preparar y aprobar otra forma de leerla.",
  WRONG_SITE: "Hay que preparar y aprobar otra forma de leerla.",
  DENIED_SITE: "Sus precios se pueden anotar a mano.",
  NO_APPROVED_RECIPE: "Una persona tiene que aprobar cómo se lee, o reanudar el canal si está en pausa.",
  KILL_SWITCH: "Se vuelve a leer cuando alguien quite la parada de emergencia en Configuración.",
}
function httpHint(status: number | undefined): string {
  if (status === 404 || status === 410) return "La página ya no existe: puede que la web haya cambiado sus direcciones."
  if (status === 429) return "La web pide ir más despacio."
  if (status !== undefined && status >= 500) return "La web tenía un problema en ese momento."
  return "La web no quiso enseñar la página."
}

export type ErrorGroup = { key: string; message: string; hint: string | null; count: number; urls: string[] }
/** Los fallos iguales, juntos: veinte páginas caídas son un solo motivo. */
export function groupErrors(errors: Run["errors"]): ErrorGroup[] {
  const groups = new Map<string, ErrorGroup>()
  for (const { code, message, url, status } of errors) {
    const key = `${code}:${status ?? ""}`
    const group = groups.get(key) ?? { key, message: status ? `${message} (${status})` : message, hint: code === "HTTP" ? httpHint(status) : (ERROR_HINT[code] ?? null), count: 0, urls: [] }
    group.count++
    if (url && !group.urls.includes(url)) group.urls.push(url)
    groups.set(key, group)
  }
  return [...groups.values()]
}
