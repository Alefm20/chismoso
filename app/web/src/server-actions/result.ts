import { unstable_rethrow } from "next/navigation"
import { ApiError, errorMessage, type ActionResult } from "@/lib/api/api-errors"

/** Ejecuta la llamada a la API y la convierte en un resultado que puede cruzar al navegador. */
export async function attempt<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { data: await fn(), error: null }
  } catch (err) {
    // La redirección a /login también es una excepción: tiene que seguir su camino.
    unstable_rethrow(err)
    const known = err instanceof ApiError ? err : null
    return { data: null, error: errorMessage(err), status: known?.status ?? 0, code: known?.code ?? null, fieldErrors: known?.fieldErrors ?? {}, details: known?.details ?? {} }
  }
}

/** Con un 404, `text` en vez del de la API: ella no sabe qué estaba haciendo la persona. */
export async function orNotFound<T>(text: string, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) throw new ApiError(404, text, null, err.code)
    throw err
  }
}
