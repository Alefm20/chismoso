// Textos en español de los motivos (`reason`) con los que la API rechaza un
// envío o una acción (communications.service, system-settings, proposals).
// La API responde en inglés; la web muestra esto en su lugar.

export const REASON_TEXT: Record<string, string> = {
  kill_switch:
    "La parada de emergencia está activa: no se envía ni se ejecuta nada hasta que la desactives en Configuración › Parada de emergencia.",
  no_valid_approval: "No hay una aprobación válida para esta versión del borrador: vuelve a aprobarlo.",
  approval_already_used: "La aprobación ya se usó: vuelve a aprobar el borrador.",
  content_changed: "El borrador cambió después de aprobarlo: vuelve a aprobarlo.",
  approval_outdated: "Esta aprobación es anterior al vínculo con la dirección del destinatario: vuelve a aprobar el borrador.",
  recipient_changed: "La dirección del destinatario cambió después de aprobar: vuelve a aprobar el borrador.",
  do_not_contact: "El destinatario está en la lista de no contactar (Configuración › Envíos y no contactar).",
  missing_unsubscribe_line: "Al primer correo le falta la línea de baja: revisa el borrador y vuelve a aprobarlo.",
  rate_limited_daily: "Se alcanzó el límite diario de primeros contactos.",
  rate_limited_domain: "Ya se escribió hace poco a ese dominio.",
  offer_outdated: "La oferta está desactualizada.",
  offer_closed: "La oferta está cerrada o duplicada.",
  already_sent: "Ya se envió un correo igual a este destinatario para este objetivo.",
  application_already_sent: "Esta candidatura ya se envió por correo: lo posterior va como seguimiento.",
  mail_account_not_connected: "La cuenta de correo no está conectada.",
  send_outcome_unknown:
    "No se sabe si el correo salió. Comprueba Gmail y márcalo como «Salió» o «No salió» en el propio borrador.",
  actually_sent: "El correo sí salió: aparece en Enviados de Gmail. Lo he registrado como enviado.",
  gmail_unavailable: "Gmail no responde, prueba luego.",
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

export function errorAttemptId(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null
  const id = (error as { attemptId?: unknown }).attemptId
  return typeof id === "string" ? id : null
}
