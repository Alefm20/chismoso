// Subida de un archivo de tasas dentro del JSON (.xlsx en base64 o CSV). Va por aquí porque
// las server actions admiten 1 MB. La API vuelve a mirar el permiso y los datos.
import { passthrough, sameOriginJson, unreachable } from "@/lib/api/agent-plan-proxy"
import { apiBaseUrl, clientKeyHeader } from "@/lib/api/base"
import { withSession } from "@/lib/session/with-session"

/** Lo mismo que admite la API en esta ruta. */
const MAX_BODY = 3 * 1024 * 1024

/** El cuerpo como texto, o null en cuanto pasa del tope. */
async function readLimited(req: Request): Promise<string | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return null
  const reader = req.body?.getReader()
  if (!reader) return ""
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return Buffer.concat(chunks).toString("utf8")
    size += value.byteLength
    if (size > MAX_BODY) {
      void reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
}

function parse(text: string) {
  let body: Record<string, unknown> | null
  try {
    body = JSON.parse(text)
  } catch {
    return null
  }
  const { seriesKey, format, content, dryRun } = body ?? {}
  // dryRun obligatorio: que nadie importe creyendo que era la vista previa, ni al revés.
  const valid = typeof seriesKey === "string" && (format === "csv" || format === "xlsx") && typeof content === "string" && typeof dryRun === "boolean"
  return valid ? { seriesKey, format, content, dryRun } : null
}

export const POST = withSession(async (req, _ctx, session) => {
  if (!sameOriginJson(req)) return Response.json({ message: "Petición no permitida" }, { status: 403 })
  const text = await readLimited(req)
  if (text === null) return Response.json({ message: "El archivo pasa de 1,5 MB. Divídelo en varios." }, { status: 413 })
  const input = parse(text)
  if (!input) return Response.json({ message: "No se pudo leer el archivo. Vuelve a elegirlo." }, { status: 400 })
  try {
    return await passthrough(
      await fetch(`${apiBaseUrl()}/fx/rates/import`, {
        method: "POST",
        headers: { ...clientKeyHeader(), Cookie: session.cookie, "Content-Type": "application/json" },
        body: JSON.stringify(input),
        cache: "no-store",
      }),
    )
  } catch {
    return unreachable()
  }
})
