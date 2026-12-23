// Quién hizo algo, dicho a la persona que mira la pantalla.

/** «Tú» solo si es la propia persona; sin saber quién fue, «Una persona». */
export function actorName({ actorType, actorId }: { actorType: string; actorId: string | null }, myId: string | null): string {
  if (actorType === "AGENT") return "El asistente"
  if (actorType !== "PERSON") return "El sistema"
  if (!actorId || !myId) return "Una persona"
  return actorId === myId ? "Tú" : "Otra persona"
}
