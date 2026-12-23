import createClient from "openapi-fetch"
import type { paths } from "./schema"
import { errorAttemptId, errorBodyMessage, errorReason } from "./api-errors"

// DEC-010: la API solo escucha en 127.0.0.1; este cliente solo se usa desde
// Server Components y Server Actions, nunca desde el navegador — por eso lee
// WEB_CLIENT_KEY (sin prefijo NEXT_PUBLIC_) y no se expone al cliente.
export const api = createClient<paths>({
  baseUrl: process.env.API_URL ?? "http://127.0.0.1:4000",
  headers: {
    "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "",
  },
})

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    // Motivo estable de la API (p. ej. "kill_switch"), si lo trae.
    public reason: string | null = null,
    // Solo `send_outcome_unknown`: intento a resolver con «Salió» / «No salió».
    public attemptId: string | null = null,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

// openapi-fetch devuelve { data, error } en vez de lanzar; esto homogeniza
// el camino feliz para las páginas de servidor que solo quieren el dato o
// una excepción legible (error.js de Next.js la captura).
export function unwrap<T>(result: { data?: T; error?: unknown; response: Response }): T {
  if (result.error !== undefined) {
    const message = errorBodyMessage(result.error) ?? result.response.statusText
    throw new ApiError(result.response.status, message, errorReason(result.error), errorAttemptId(result.error))
  }
  if (result.data === undefined) {
    throw new ApiError(result.response.status, "empty response")
  }
  return result.data
}
