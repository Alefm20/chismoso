// REQ-095 AC8. La línea de baja cierra el cuerpo del primer correo y forma parte del
// borrador que se aprueba (y de su hash): lo aprobado es exactamente lo que sale.
// El borrador guarda la línea usada (OutreachDraft.unsubscribeLine): cambiar el texto en
// Configuración no invalida lo ya aprobado.
export function hasUnsubscribeLine(body: string, line: string): boolean {
  const text = line.trim();
  return text !== '' && body.trimEnd().endsWith(text);
}

// Quita la línea si el cuerpo termina con ella (para sustituirla por la actual).
export function stripUnsubscribeLine(body: string, line: string | null | undefined): string {
  if (!line || !hasUnsubscribeLine(body, line)) return body;
  const trimmed = body.trimEnd();
  return trimmed.slice(0, trimmed.length - line.trim().length).trimEnd();
}

// Idempotente: si el cuerpo ya termina con ella, no la duplica; si no, la añade tras una línea en blanco.
export function withUnsubscribeLine(body: string, line: string): string {
  const text = line.trim();
  if (hasUnsubscribeLine(body, text)) return body;
  return `${body.trimEnd()}\n\n${text}`;
}
