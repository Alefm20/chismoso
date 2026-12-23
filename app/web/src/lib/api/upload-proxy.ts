// Subir un Excel a la API para su vista previa: el archivo tal cual, como multipart. Va por una
// ruta porque las server actions admiten 1 MB y la API 5. La API vuelve a mirar permiso y archivo.
import { MAX_IMPORT_BYTES } from "@/components/app/products/import-products"
import { passthrough, sameOrigin, unreachable } from "./agent-plan-proxy"
import { apiBaseUrl, clientKeyHeader } from "./base"

/** El archivo más lo que añade multipart (separadores, nombre y algún campo corto). */
const MAX_BODY = MAX_IMPORT_BYTES + 16 * 1024

/** El cuerpo, o null en cuanto pasa del tope. */
async function readLimited(req: Request): Promise<Buffer<ArrayBuffer> | null> {
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return null
  const reader = req.body?.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY) {
      void reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

export async function forwardUpload(req: Request, cookie: string, path: "/products/import/preview" | "/offers/import/preview"): Promise<Response> {
  const type = req.headers.get("content-type") ?? ""
  if (!sameOrigin(req) || !/^multipart\/form-data\b/i.test(type)) return Response.json({ message: "Petición no permitida" }, { status: 403 })
  const body = await readLimited(req)
  if (!body) return Response.json({ message: "El archivo pasa de 5 MB. Divídelo en varios." }, { status: 413 })
  try {
    return await passthrough(
      await fetch(`${apiBaseUrl()}${path}`, {
        method: "POST",
        headers: { ...clientKeyHeader(), Cookie: cookie, "Content-Type": type },
        body,
        cache: "no-store",
      }),
    )
  } catch {
    return unreachable()
  }
}
