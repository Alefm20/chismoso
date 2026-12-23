// Textos del kit inyectables: los defaults son genéricos, el consumidor pone su dominio.
export type CalendarLabels = {
  eventNoun: { one: string; other: string }
  status: { cancelled: string; muted: string }
  gridMonth: string
  gridWeek: string
  gridYear: string
  moreLabel: (n: number) => string
}

export const DEFAULT_LABELS: CalendarLabels = {
  eventNoun: { one: "evento", other: "eventos" },
  status: { cancelled: "cancelado", muted: "inactivo" },
  gridMonth: "Calendario mensual",
  gridWeek: "Calendario semanal",
  gridYear: "Calendario anual",
  moreLabel: (n) => `+${n} más`,
}

export function resolveLabels(partial?: Partial<CalendarLabels>): CalendarLabels {
  return { ...DEFAULT_LABELS, ...partial }
}

export function countLabel(n: number, labels: CalendarLabels): string {
  return n === 0 ? "" : `, ${n} ${n === 1 ? labels.eventNoun.one : labels.eventNoun.other}`
}
