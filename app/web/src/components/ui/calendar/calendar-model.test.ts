import { describe, expect, it } from "vitest"
import { groupEventsByDay, layoutWeekDay, nextFocusDay } from "./calendar-model"
import type { CalendarEvent } from "./types"

const e = (id: string, start: string, end: string): CalendarEvent => ({ id, start, end, title: id, tone: "info" })

describe("groupEventsByDay", () => {
  it("agrupa por día de la zona y ordena", () => {
    const m = groupEventsByDay(
      [e("late", "2026-12-09T23:30:00Z", "2026-12-10T00:00:00Z"), e("early", "2026-12-10T08:00:00Z", "2026-12-10T09:00:00Z")],
      "Europe/Madrid",
    )
    expect(m.get("2026-12-10")!.map((x) => x.id)).toEqual(["late", "early"])
    const c = groupEventsByDay([e("x", "2026-12-10T02:00:00Z", "2026-12-10T03:00:00Z")], "America/Caracas")
    expect([...c.keys()]).toEqual(["2026-12-09"])
  })
  it("ignora fechas inválidas", () => {
    expect(groupEventsByDay([e("x", "nope", "nope")], "UTC").size).toBe(0)
  })
})

describe("layoutWeekDay", () => {
  it("encadenados no comparten columna; cluster de 3 usa 3 columnas", () => {
    const l = layoutWeekDay(
      [
        e("a", "2026-12-02T09:00:00Z", "2026-12-02T11:00:00Z"),
        e("b", "2026-12-02T09:30:00Z", "2026-12-02T10:00:00Z"),
        e("c", "2026-12-02T09:45:00Z", "2026-12-02T10:15:00Z"),
        e("d", "2026-12-02T13:00:00Z", "2026-12-02T14:00:00Z"),
      ],
      "UTC",
    )
    expect(l.map((x) => [x.event.id, x.col, x.cols])).toEqual([["a", 0, 3], ["b", 1, 3], ["c", 2, 3], ["d", 0, 1]])
  })
  it("mínimo visual 20 min y evento sin fin válido", () => {
    const [x] = layoutWeekDay([e("a", "2026-12-02T09:00:00Z", "2026-12-02T09:00:00Z")], "UTC")
    expect(x.height).toBe(20)
    expect(x.top).toBe(540)
  })
})

describe("nextFocusDay", () => {
  it("en semana ↑/↓ no navegan y otras teclas devuelven null", () => {
    expect(nextFocusDay("2026-12-02", "week", "ArrowUp", "2026-12-02")).toBeNull()
    expect(nextFocusDay("2026-12-02", "week", "x", "2026-12-02")).toBeNull()
    expect(nextFocusDay("2026-12-02", "week", "PageDown", "2026-12-02")).toBe("2026-12-09")
  })
})
