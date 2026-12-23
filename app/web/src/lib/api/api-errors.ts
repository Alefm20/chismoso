// Textos en español de los motivos (`reason`) con los que la API rechaza una
// acción. La API responde en inglés; la web muestra esto en su lugar.

export const REASON_TEXT: Record<string, string> = {
  kill_switch:
    "La parada de emergencia está activa: no se ejecuta nada hasta que la desactives en Configuración › Parada de emergencia.",
}

export function reasonMessage(reason: unknown): string | null {
  return typeof reason === "string" && reason in REASON_TEXT ? REASON_TEXT[reason] : null
}

// Mensaje a mostrar para un cuerpo de error de la API: el texto del motivo si lo
// conocemos; si no, el `message` de la API; si no, null.
export function errorBodyMessage(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null
  const body = error as { reason?: unknown; message?: unknown }
  const byReason = reasonMessage(body.reason)
  if (byReason) return byReason
  if (Array.isArray(body.message)) return body.message.map(String).join(", ")
  return typeof body.message === "string" ? body.message : null
}

export function errorReason(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null
  const reason = (error as { reason?: unknown }).reason
  return typeof reason === "string" ? reason : null
}
