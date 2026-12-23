import { afterEach, describe, expect, it, vi } from "vitest"
import { useState } from "react"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { Calendar, type CalendarProps } from "./index"
import { HOUR_HEIGHT } from "./calendar-week"
import type { CalendarEvent } from "./types"

afterEach(cleanup)

const TZ = "Europe/Madrid"
const NOW = new Date("2026-12-02T10:30:00Z") // 11:30 en Madrid
const ev = (id: string, start: string, end: string, extra: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id, start, end, title: `Evento ${id}`, tone: "primary", ...extra,
})

function setup(over: Partial<CalendarProps> = {}) {
  const props: CalendarProps = {
    events: [],
    view: "month",
    date: "2026-12-02",
    timeZone: TZ,
    now: NOW,
    onViewChange: vi.fn(),
    onDateChange: vi.fn(),
    onSelect: vi.fn(),
    onEmptySlot: vi.fn(),
    ...over,
  }
  render(<Calendar {...props} />)
  return props
}
const cell = (day: string) => document.querySelector<HTMLElement>(`[data-day="${day}"]`)!

describe("toolbar", () => {
  it("etiqueta del periodo aria-live y pestañas a la derecha", () => {
    setup()
    const label = screen.getByRole("heading", { name: "Diciembre 2026" })
    expect(label.getAttribute("aria-live")).toBe("polite")
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent)
    expect(tabs).toEqual(["Semana", "Mes", "Año"])
    const bar = screen.getByRole("heading", { name: "Diciembre 2026" }).closest("[data-slot=calendar-toolbar]")!
    // izquierda (nav + etiqueta) antes que las pestañas en el DOM
    expect(bar.children[0].contains(label)).toBe(true)
    expect(bar.children[1].contains(screen.getByRole("tab", { name: "Mes" }))).toBe(true)
    expect(screen.getByRole("tab", { name: "Mes" }).getAttribute("aria-selected")).toBe("true")
  })
  it("navega con ‹ › Hoy y cambia de vista", () => {
    const p = setup()
    fireEvent.click(screen.getByRole("button", { name: /Anterior/ }))
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-11-01")
    fireEvent.click(screen.getByRole("button", { name: /Siguiente/ }))
    expect(p.onDateChange).toHaveBeenLastCalledWith("2027-01-01")
    fireEvent.click(screen.getByRole("button", { name: "Hoy" }))
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-12-02")
    fireEvent.click(screen.getByRole("tab", { name: "Semana" }))
    expect(p.onViewChange).toHaveBeenCalledWith("week")
  })
})

describe("navegación de periodo", () => {
  it("Mes fija el día 1; Año el 1 de enero; Semana ±7 días", () => {
    const p = setup({ date: "2026-11-30" })
    fireEvent.click(screen.getByRole("button", { name: /Siguiente/ }))
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-12-01")
    cleanup()
    const y = setup({ view: "year", date: "2026-06-15" })
    fireEvent.click(screen.getByRole("button", { name: /Siguiente/ }))
    expect(y.onDateChange).toHaveBeenLastCalledWith("2027-01-01")
    cleanup()
    const w = setup({ view: "week", date: "2026-12-02" })
    fireEvent.click(screen.getByRole("button", { name: /Siguiente/ }))
    expect(w.onDateChange).toHaveBeenLastCalledWith("2026-12-09")
  })
})

describe("mes", () => {
  it("muestra la rejilla 6x7 vacía, cabecera y hoy resaltado", () => {
    setup({ emptyHint: "Sin eventos este mes" })
    const grid = screen.getByRole("grid")
    expect(within(grid).getAllByRole("columnheader").map((c) => c.textContent)).toEqual(
      ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"],
    )
    expect(within(grid).getAllByRole("gridcell")).toHaveLength(42)
    expect(cell("2026-12-02").querySelector("[data-today]")).not.toBeNull()
    expect(screen.getByText("Sin eventos este mes")).toBeTruthy()
  })
  it("coloca el evento en el día de la zona (23:30Z en Madrid cae al día siguiente)", () => {
    setup({ events: [ev("a", "2026-12-09T23:30:00Z", "2026-12-10T00:30:00Z")] })
    expect(within(cell("2026-12-10")).getByText("Evento a")).toBeTruthy()
    expect(within(cell("2026-12-09")).queryByText("Evento a")).toBeNull()
    expect(cell("2026-12-10").getAttribute("aria-label")).toBe("jueves, 10 de diciembre de 2026, 1 evento")
  })
  it("máx. 3 eventos y «+N más» llama a onShowMore vía cambio a semana", () => {
    const evs = [1, 2, 3, 4, 5].map((i) => ev(String(i), `2026-12-10T0${i}:00:00Z`, `2026-12-10T0${i}:30:00Z`))
    const p = setup({ events: evs })
    expect(within(cell("2026-12-10")).getAllByRole("button", { name: /Evento/ })).toHaveLength(3)
    fireEvent.click(screen.getByRole("button", { name: "+2 más" }))
    expect(p.onDateChange).toHaveBeenCalledWith("2026-12-10")
    expect(p.onViewChange).toHaveBeenCalledWith("week")
    expect(p.onEmptySlot).not.toHaveBeenCalled()
  })
  it("clic en hueco -> onEmptySlot; clic en evento -> onSelect", () => {
    const p = setup({ events: [ev("a", "2026-12-10T09:00:00Z", "2026-12-10T10:00:00Z")] })
    fireEvent.click(cell("2026-12-15"))
    expect(p.onEmptySlot).toHaveBeenCalledWith({ day: "2026-12-15" })
    fireEvent.click(screen.getByRole("button", { name: /Evento a/ }))
    expect(p.onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }))
    expect(p.onEmptySlot).toHaveBeenCalledTimes(1)
  })
  it("cancelado tachado y seleccionado marcado", () => {
    setup({ selectedId: "a", events: [ev("a", "2026-12-10T09:00:00Z", "2026-12-10T10:00:00Z", { status: "cancelled" })] })
    const b = screen.getByRole("button", { name: /Evento a/ })
    expect(b.className).toContain("line-through")
    expect(b.getAttribute("aria-pressed")).toBe("true")
  })
})

describe("semana", () => {
  const evs = [
    ev("a", "2026-12-02T09:00:00Z", "2026-12-02T10:00:00Z"), // 10:00-11:00 Madrid
    ev("b", "2026-12-02T09:30:00Z", "2026-12-02T10:30:00Z"), // solapa con a
    ev("c", "2026-12-02T12:00:00Z", "2026-12-02T12:05:00Z"), // corto: mín. 20 min
  ]
  it("posiciona por minuto en la zona, alto por duración y solapes lado a lado", () => {
    setup({ view: "week", events: evs })
    const a = screen.getByRole("button", { name: /Evento a/ })
    const b = screen.getByRole("button", { name: /Evento b/ })
    const c = screen.getByRole("button", { name: /Evento c/ })
    expect(a.style.top).toBe(`${10 * HOUR_HEIGHT}px`)
    expect(a.style.height).toBe(`${HOUR_HEIGHT - 2}px`)
    expect(a.style.width).toBe("calc(50% - 2px)")
    expect(a.style.left).toBe("calc(0% + 1px)")
    expect(b.style.left).toBe("calc(50% + 1px)")
    expect(b.style.top).toBe(`${10.5 * HOUR_HEIGHT}px`)
    expect(c.style.width).toBe("calc(100% - 2px)")
    expect(c.style.height).toBe(`${(20 / 60) * HOUR_HEIGHT - 2}px`)
  })
  it("ninguna clase anula el ancho en línea del bloque (no se sale de su columna)", () => {
    // Regresión: `!w-auto` forzaba width:auto !important y el bloque tomaba el
    // ancho de su texto, invadiendo el día siguiente (visto en Chrome).
    setup({ view: "week", events: evs })
    for (const name of [/Evento a/, /Evento b/, /Evento c/]) {
      const chip = screen.getByRole("button", { name })
      expect(chip.className).not.toMatch(/!w-|w-auto|!h-/)
      expect(chip.style.width).toMatch(/^calc\(\d+(\.\d+)?% - 2px\)$/)
    }
  })
  it("7 columnas, línea de ahora en hoy con now inyectado y franja 07–21", () => {
    setup({ view: "week", events: evs })
    expect(within(screen.getByRole("grid")).getAllByRole("gridcell")).toHaveLength(7)
    const line = screen.getByTestId("now-line")
    expect(line.style.top).toBe(`${11.5 * HOUR_HEIGHT}px`)
    expect(cell("2026-12-02").contains(line)).toBe(true)
    expect((screen.getByTestId("week-scroll") as HTMLElement).style.height).toBe(`${14 * HOUR_HEIGHT}px`)
    expect((screen.getByTestId("week-scroll") as HTMLElement).scrollTop).toBe(7 * HOUR_HEIGHT)
  })
  it("clic en franja vacía -> onEmptySlot con día y hora", () => {
    const p = setup({ view: "week" })
    fireEvent.click(cell("2026-12-03"), { clientY: 9 * HOUR_HEIGHT + 5 })
    expect(p.onEmptySlot).toHaveBeenCalledWith({ day: "2026-12-03", hour: 9 })
  })
  it("etiqueta de la semana", () => {
    setup({ view: "week", date: "2026-11-30" })
    expect(screen.getByRole("heading", { name: "30 nov – 6 dic 2026" })).toBeTruthy()
  })
})

describe("año", () => {
  it("12 meses con punto en días con eventos y navega a mes", () => {
    const p = setup({ view: "year", events: [ev("a", "2026-12-09T23:30:00Z", "2026-12-10T00:30:00Z")] })
    expect(screen.getAllByRole("button", { name: /^(Enero|Febrero|Marzo|Abril|Mayo|Junio|Julio|Agosto|Septiembre|Octubre|Noviembre|Diciembre)$/ })).toHaveLength(12)
    expect(screen.getAllByTestId("year-dot")).toHaveLength(1)
    expect(cell("2026-12-10").querySelector("[data-testid=year-dot]")).not.toBeNull()
    fireEvent.click(cell("2026-12-10"))
    expect(p.onDateChange).toHaveBeenCalledWith("2026-12-10")
    expect(p.onViewChange).toHaveBeenCalledWith("month")
    fireEvent.click(screen.getByRole("button", { name: "Marzo" }))
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-03-01")
  })
})

describe("teclado", () => {
  // Cada pulsación es independiente: el foco sale (se vacía la petición pendiente).
  const key = (k: string, day = "2026-12-02") => {
    fireEvent.keyDown(cell(day), { key: k })
    fireEvent.blur(cell(day), { relatedTarget: document.body })
  }
  it("flechas, RePág/AvPág, Inicio/Fin y T", () => {
    const p = setup()
    key("ArrowRight")
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-12-03")
    key("ArrowLeft")
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-12-01")
    key("ArrowDown")
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-12-09")
    key("ArrowUp")
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-11-25")
    key("PageDown")
    expect(p.onDateChange).toHaveBeenLastCalledWith("2027-01-02")
    key("PageUp")
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-11-02")
    key("Home")
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-11-30")
    key("End")
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-12-06")
  })
  it("T vuelve a hoy desde otra fecha", () => {
    const p = setup({ date: "2026-12-20" })
    key("t", "2026-12-20")
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-12-02")
  })
  it("Intro en celda vacía crea; en celda con eventos entra al primer evento", () => {
    const p = setup({ events: [ev("a", "2026-12-10T09:00:00Z", "2026-12-10T10:00:00Z")] })
    key("Enter", "2026-12-11")
    expect(p.onEmptySlot).toHaveBeenCalledWith({ day: "2026-12-11" })
    key("Enter", "2026-12-10")
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Evento a/ }))
    expect(p.onSelect).not.toHaveBeenCalled()
  })
  it("foco itinerante: solo la celda de la fecha es tabulable", () => {
    setup()
    expect(cell("2026-12-02").tabIndex).toBe(0)
    expect(cell("2026-12-03").tabIndex).toBe(-1)
  })
  it("las teclas desde un evento no mueven el día", () => {
    const p = setup({ events: [ev("a", "2026-12-10T09:00:00Z", "2026-12-10T10:00:00Z")] })
    fireEvent.keyDown(screen.getByRole("button", { name: /Evento a/ }), { key: "ArrowRight" })
    expect(p.onDateChange).not.toHaveBeenCalled()
  })
})

const tabStops = (root: Element) =>
  [...root.querySelectorAll<HTMLElement>("button, [tabindex], a[href]")].filter((e) => e.tabIndex >= 0)

describe("teclado de dos niveles", () => {
  const two = [
    ev("a", "2026-12-10T08:00:00Z", "2026-12-10T09:00:00Z"),
    ev("b", "2026-12-10T10:00:00Z", "2026-12-10T11:00:00Z"),
    ev("c", "2026-12-10T12:00:00Z", "2026-12-10T13:00:00Z"),
    ev("d", "2026-12-10T14:00:00Z", "2026-12-10T15:00:00Z"),
    ev("e", "2026-12-10T16:00:00Z", "2026-12-10T17:00:00Z"),
  ]
  it("Mes con muchos eventos: una sola parada de Tab en la cuadrícula", () => {
    setup({ events: two })
    expect(tabStops(screen.getByRole("grid"))).toHaveLength(1)
  })
  it("Año: una sola parada de Tab", () => {
    setup({ view: "year", events: two })
    expect(tabStops(document.querySelector("[aria-label='Calendario anual']")!)).toHaveLength(1)
  })
  it("Semana: una sola parada de Tab", () => {
    setup({ view: "week", date: "2026-12-10", events: two })
    expect(tabStops(screen.getByRole("grid"))).toHaveLength(1)
  })
  it("Intro/F2 entra, ↓ llega al 2.º evento, Intro lo selecciona, Esc vuelve a la celda", () => {
    const p = setup({ events: two })
    const c = cell("2026-12-10")
    c.focus()
    fireEvent.keyDown(c, { key: "F2" })
    const first = screen.getByRole("button", { name: /Evento a/ })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: "ArrowDown" })
    const second = screen.getByRole("button", { name: /Evento b/ })
    expect(document.activeElement).toBe(second)
    fireEvent.keyDown(second, { key: "ArrowUp" })
    expect(document.activeElement).toBe(first)
    fireEvent.keyDown(first, { key: "ArrowDown" })
    fireEvent.keyDown(second, { key: "Enter" })
    expect(p.onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "b" }))
    fireEvent.keyDown(second, { key: "Escape" })
    expect(document.activeElement).toBe(c)
  })
  it("↓ llega a «+N más»", () => {
    setup({ events: two })
    const c = cell("2026-12-10")
    fireEvent.keyDown(c, { key: "Enter" })
    for (let i = 0; i < 3; i++) fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" })
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "+2 más" }))
  })
  it("Semana: ↓ cambia de hora y Intro en franja vacía crea con esa hora", () => {
    const p = setup({ view: "week", date: "2026-12-03" })
    const c = cell("2026-12-03")
    fireEvent.keyDown(c, { key: "ArrowDown" })
    fireEvent.keyDown(c, { key: "ArrowDown" })
    fireEvent.keyDown(c, { key: "Enter" })
    expect(p.onEmptySlot).toHaveBeenCalledWith({ day: "2026-12-03", hour: 11 })
    expect(p.onDateChange).not.toHaveBeenCalled()
  })
  it("Semana: Intro en una franja con evento entra a él", () => {
    setup({ view: "week", date: "2026-12-10", events: [ev("a", "2026-12-10T08:00:00Z", "2026-12-10T09:00:00Z")] }) // 09:00 Madrid
    fireEvent.keyDown(cell("2026-12-10"), { key: "Enter" })
    expect(document.activeElement).toBe(screen.getByRole("button", { name: /Evento a/ }))
  })
  it("Año: flechas, RePág año, T y Intro navega a Mes", () => {
    const p = setup({ view: "year", date: "2026-12-10" })
    const d = cell("2026-12-10")
    fireEvent.keyDown(d, { key: "ArrowDown" })
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-12-17")
    fireEvent.blur(d, { relatedTarget: document.body }) // pulsaciones independientes
    fireEvent.keyDown(d, { key: "PageDown" })
    expect(p.onDateChange).toHaveBeenLastCalledWith("2027-12-10")
    fireEvent.keyDown(d, { key: "Enter" })
    expect(p.onDateChange).toHaveBeenLastCalledWith("2026-12-10")
    expect(p.onViewChange).toHaveBeenLastCalledWith("month")
  })
})

describe("foco tras navegar", () => {
  function Harness() {
    const [date, setDate] = useState("2026-12-02")
    return (
      <>
        <button onClick={() => setDate("2026-11-02")}>externo</button>
        <Calendar events={[]} view="month" date={date} timeZone={TZ} now={NOW} onViewChange={() => {}} onDateChange={setDate} onSelect={() => {}} />
      </>
    )
  }
  it("el foco sigue al día pedido con teclado", () => {
    render(<Harness />)
    cell("2026-12-02").focus()
    fireEvent.keyDown(cell("2026-12-02"), { key: "ArrowRight" })
    expect(document.activeElement).toBe(cell("2026-12-03"))
  })
  it("dos flechas seguidas con la URL tardía acumulan: 10 -> 12", () => {
    const onDateChange = vi.fn()
    const base = { events: [], view: "month" as const, timeZone: TZ, now: NOW, onViewChange: () => {}, onDateChange, onSelect: () => {} }
    const { rerender } = render(<Calendar {...base} date="2026-12-10" />)
    cell("2026-12-10").focus()
    fireEvent.keyDown(cell("2026-12-10"), { key: "ArrowRight" })
    fireEvent.keyDown(cell("2026-12-10"), { key: "ArrowRight" })
    expect(onDateChange).toHaveBeenLastCalledWith("2026-12-12")
    rerender(<Calendar {...base} date="2026-12-12" />)
    expect(document.activeElement).toBe(cell("2026-12-12"))
  })
  it("una petición de teclado sin respuesta no queda pegada y roba el foco más tarde", () => {
    const base = { events: [], view: "month" as const, timeZone: TZ, now: NOW, onViewChange: () => {}, onDateChange: () => {}, onSelect: () => {} }
    const { rerender } = render(<Calendar {...base} date="2026-12-02" />)
    cell("2026-12-02").focus()
    fireEvent.keyDown(cell("2026-12-02"), { key: "ArrowRight" }) // pide 12-03, el padre no cambia
    rerender(<Calendar {...base} date="2026-12-09" />) // cambio ajeno
    expect(document.activeElement).not.toBe(cell("2026-12-09"))
  })
  it("la fecha pedida puede llegar tarde (varios renders después)", () => {
    const base = { events: [], view: "month" as const, timeZone: TZ, now: NOW, onViewChange: () => {}, onDateChange: () => {}, onSelect: () => {} }
    const { rerender } = render(<Calendar {...base} date="2026-12-02" />)
    cell("2026-12-02").focus()
    fireEvent.keyDown(cell("2026-12-02"), { key: "ArrowRight" })
    for (let i = 0; i < 3; i++) rerender(<Calendar {...base} date="2026-12-02" emptyHint={`r${i}`} />)
    const real = Date.now
    Date.now = () => real() + 10_000
    try {
      rerender(<Calendar {...base} date="2026-12-03" />)
    } finally {
      Date.now = real
    }
    expect(document.activeElement).toBe(cell("2026-12-03"))
  })
  it("Siguiente/Anterior/Hoy vacían la petición pendiente", () => {
    const base = { events: [], view: "month" as const, timeZone: TZ, now: NOW, onViewChange: () => {}, onDateChange: () => {}, onSelect: () => {} }
    const { rerender } = render(<Calendar {...base} date="2026-12-02" />)
    cell("2026-12-02").focus()
    fireEvent.keyDown(cell("2026-12-02"), { key: "ArrowRight" })
    fireEvent.click(screen.getByRole("button", { name: /Siguiente/ }))
    rerender(<Calendar {...base} date="2026-12-03" />)
    expect(document.activeElement).not.toBe(cell("2026-12-03"))
  })
  it("un cambio por la barra no roba el foco y no queda pegado", () => {
    render(<Harness />)
    cell("2026-12-02").focus()
    fireEvent.keyDown(cell("2026-12-02"), { key: "ArrowDown" }) // pide 12-09
    fireEvent.click(screen.getByRole("button", { name: "externo" })) // pero antes cambia otra vía
    expect(document.activeElement).not.toBe(cell("2026-11-02"))
    fireEvent.click(screen.getByRole("button", { name: /Siguiente/ }))
    expect(document.activeElement).not.toBe(cell("2026-12-02"))
  })
})

describe("etiquetas inyectables y estado actual", () => {
  const labels = {
    eventNoun: { one: "entrevista", other: "entrevistas" },
    status: { cancelled: "cancelada", muted: "hecha" },
    gridMonth: "Mes de entrevistas",
    gridWeek: "Semana de entrevistas",
    gridYear: "Año de entrevistas",
    moreLabel: (n: number) => `${n} más…`,
  }
  it("usa los textos del consumidor en Mes", () => {
    setup({
      labels,
      events: [
        ev("a", "2026-12-10T09:00:00Z", "2026-12-10T10:00:00Z", { status: "cancelled" }),
        ...[1, 2, 3, 4].map((i) => ev(`m${i}`, `2026-12-15T0${i}:00:00Z`, `2026-12-15T0${i}:30:00Z`)),
      ],
    })
    expect(cell("2026-12-10").getAttribute("aria-label")).toBe("jueves, 10 de diciembre de 2026, 1 entrevista")
    expect(cell("2026-12-15").getAttribute("aria-label")).toContain("4 entrevistas")
    expect(screen.getByRole("grid", { name: "Mes de entrevistas" })).toBeTruthy()
    expect(screen.getByRole("button", { name: /Evento a.*cancelada/ })).toBeTruthy()
    expect(screen.getByRole("button", { name: "1 más…" })).toBeTruthy()
  })
  it("Semana y Año usan sus etiquetas", () => {
    setup({ labels, view: "week" })
    expect(screen.getByRole("grid", { name: "Semana de entrevistas" })).toBeTruthy()
    cleanup()
    setup({ labels, view: "year" })
    expect(screen.getByRole("group", { name: "Año de entrevistas" })).toBeTruthy()
  })
  it("aria-current=date solo en hoy (Mes, Semana, Año)", () => {
    for (const view of ["month", "week", "year"] as const) {
      setup({ view })
      const cur = document.querySelectorAll("[aria-current=date]")
      expect(cur).toHaveLength(1)
      expect((cur[0] as HTMLElement).dataset.day).toBe("2026-12-02")
      cleanup()
    }
  })
})

describe("etiqueta de evento", () => {
  it("por defecto incluye título, hora, subtítulo y estado; getEventLabel la sustituye", () => {
    const e1 = ev("a", "2026-12-10T09:00:00Z", "2026-12-10T10:00:00Z", { subtitle: "Acme", status: "muted" })
    setup({ events: [e1] })
    expect(screen.getByRole("button", { name: "Evento a, 10:00, Acme, inactivo" })).toBeTruthy()
    cleanup()
    setup({ events: [e1], getEventLabel: (x) => `Entrevista ${x.title}` })
    expect(screen.getByRole("button", { name: "Entrevista Evento a" })).toBeTruthy()
  })
})

describe("semana con cambio de hora (Madrid 29-mar-2026)", () => {
  it("posición y alto en minutos de reloj local", () => {
    // 00:30Z = 01:30 CET; 01:30Z = 03:30 CEST (salto 02:00 -> 03:00).
    setup({
      view: "week",
      date: "2026-03-29",
      now: new Date("2026-03-29T12:00:00Z"),
      events: [
        ev("x", "2026-03-29T00:30:00Z", "2026-03-29T01:30:00Z"),
        ev("y", "2026-03-29T08:00:00Z", "2026-03-29T09:00:00Z"),
      ],
    })
    const x = screen.getByRole("button", { name: /Evento x/ })
    expect(x.style.top).toBe(`${1.5 * HOUR_HEIGHT}px`)
    expect(x.style.height).toBe(`${2 * HOUR_HEIGHT - 2}px`)
    const y = screen.getByRole("button", { name: /Evento y/ })
    expect(y.style.top).toBe(`${10 * HOUR_HEIGHT}px`)
    expect(y.style.height).toBe(`${HOUR_HEIGHT - 2}px`)
  })
})
