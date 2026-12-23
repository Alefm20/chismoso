import { act, renderHook } from "@testing-library/react"
import { createElement } from "react"
import { renderToString } from "react-dom/server"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useTablePreferences, type TablePreferenceColumn } from "./use-table-preferences"

const KEY = "findwork.table.t1"
const LEGACY = "findwork.legacy.visible"
const COLUMNS = [
  { id: "a", defaultVisible: true, defaultSize: 100 },
  { id: "b", defaultVisible: false },
  { id: "c" },
]

function render(columns: TablePreferenceColumn[] = COLUMNS, options?: { legacyVisibilityKey?: string }) {
  return renderHook(() => useTablePreferences("t1", columns, options))
}

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe("useTablePreferences", () => {
  it("devuelve los defaults sin preferencia guardada", () => {
    const { result } = render()
    expect(result.current.visibility).toEqual({ a: true, b: false, c: true })
    expect(result.current.order).toEqual(["a", "b", "c"])
    expect(result.current.sizing).toEqual({ a: 100 })
    expect(result.current.density).toBe("comfortable")
  })

  it("fusiona la preferencia guardada con los defaults", () => {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, visibility: { a: false }, order: ["c", "a", "b"], sizing: { b: 80 }, density: "compact" }))
    const { result } = render()
    expect(result.current.visibility).toEqual({ a: false, b: false, c: true })
    expect(result.current.order).toEqual(["c", "a", "b"])
    expect(result.current.sizing).toEqual({ a: 100, b: 80 })
    expect(result.current.density).toBe("compact")
  })

  it("añade columnas nuevas con su default y al final del orden", () => {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, visibility: { b: true }, order: ["b", "a"], sizing: {}, density: "comfortable" }))
    const { result } = render()
    expect(result.current.visibility).toEqual({ a: true, b: true, c: true })
    expect(result.current.order).toEqual(["b", "a", "c"])
  })

  it("ignora ids guardados que ya no existen", () => {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, visibility: { zz: true }, order: ["zz", "c"], sizing: { zz: 9 }, density: "comfortable" }))
    const { result } = render()
    expect(result.current.visibility).not.toHaveProperty("zz")
    expect(result.current.order).toEqual(["c", "a", "b"])
    expect(result.current.sizing).toEqual({ a: 100 })
  })

  it("usa defaults con JSON corrupto", () => {
    localStorage.setItem(KEY, "{nope")
    const { result } = render()
    expect(result.current.visibility).toEqual({ a: true, b: false, c: true })
  })

  it("usa defaults con versión distinta", () => {
    localStorage.setItem(KEY, JSON.stringify({ v: 2, visibility: { a: false }, order: [], sizing: {}, density: "compact" }))
    const { result } = render()
    expect(result.current.visibility.a).toBe(true)
    expect(result.current.density).toBe("comfortable")
  })

  it("migra la clave legacy y la borra al primer guardado", () => {
    localStorage.setItem(LEGACY, JSON.stringify({ a: false, b: true, zz: true }))
    const { result } = render(COLUMNS, { legacyVisibilityKey: LEGACY })
    expect(result.current.visibility).toEqual({ a: false, b: true, c: true })
    act(() => result.current.setDensity("compact"))
    expect(localStorage.getItem(LEGACY)).toBeNull()
    expect(JSON.parse(localStorage.getItem(KEY)!)).toMatchObject({ v: 1, visibility: { a: false, b: true, c: true }, density: "compact" })
    expect(result.current.visibility).toEqual({ a: false, b: true, c: true })
  })

  it("persiste cambios y mantiene la referencia estable", () => {
    const { result, rerender } = render()
    const before = result.current.visibility
    rerender()
    expect(result.current.visibility).toBe(before)
    act(() => result.current.toggle("b"))
    expect(result.current.visibility.b).toBe(true)
    act(() => result.current.setVisibility("a", false))
    act(() => result.current.setOrder(["c", "b", "a"]))
    act(() => result.current.setSizing({ c: 150 }))
    expect(result.current.visibility).toEqual({ a: false, b: true, c: true })
    expect(result.current.order).toEqual(["c", "b", "a"])
    expect(result.current.sizing).toEqual({ a: 100, c: 150 })
  })

  it("reset vuelve a los defaults", () => {
    const { result } = render()
    act(() => result.current.toggle("a"))
    act(() => result.current.setDensity("compact"))
    act(() => result.current.reset())
    expect(result.current.visibility).toEqual({ a: true, b: false, c: true })
    expect(result.current.density).toBe("comfortable")
    expect(localStorage.getItem(KEY)).toBeNull()
  })

  it("funciona con defaults si localStorage lanza", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied")
    })
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("denied")
    })
    const { result } = render()
    expect(result.current.visibility).toEqual({ a: true, b: false, c: true })
    expect(() => act(() => result.current.toggle("a"))).not.toThrow()
  })

  it("setters encadenados en el mismo handler no se pisan", () => {
    const { result } = render()
    act(() => {
      result.current.setOrder(["c", "b", "a"])
      result.current.setSizing({ b: 200 })
      result.current.toggle("b")
    })
    expect(result.current.order).toEqual(["c", "b", "a"])
    expect(result.current.sizing).toEqual({ a: 100, b: 200 })
    expect(result.current.visibility.b).toBe(true)
  })

  it("setOrder guarda el orden normalizado", () => {
    const { result } = render()
    act(() => result.current.setOrder(["zz", "c", "c"]))
    expect(JSON.parse(localStorage.getItem(KEY)!).order).toEqual(["c", "a", "b"])
  })

  it("limita el sizing a [80, 600] y descarta valores no válidos", () => {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, visibility: {}, order: [], sizing: { a: 10, b: 9000, c: -5 }, density: "comfortable" }))
    const { result } = render()
    expect(result.current.sizing).toEqual({ a: 80, b: 600 })
    act(() => result.current.setSizing({ a: 700, b: Number.NaN, c: 0 }))
    const saved = JSON.parse(localStorage.getItem(KEY)!).sizing
    expect(saved).toEqual({ a: 600, b: 600 })
    expect(result.current.sizing).toEqual({ a: 600, b: 600 })
  })

  it("clearSizing borra el tamaño guardado y vuelve al default", () => {
    const { result } = render()
    act(() => result.current.setSizing({ a: 300, c: 250 }))
    act(() => result.current.clearSizing(["a", "c"]))
    const saved = JSON.parse(localStorage.getItem(KEY)!).sizing
    expect(saved).toEqual({ a: 100 })
    expect(result.current.sizing).toEqual({ a: 100 })
  })

  it("en servidor pinta los defaults aunque haya preferencia guardada", () => {
    localStorage.setItem(KEY, JSON.stringify({ v: 1, visibility: { a: false }, order: [], sizing: {}, density: "compact" }))
    function Probe() {
      const p = useTablePreferences("t1", COLUMNS)
      return createElement("span", null, `${p.visibility.a}-${p.density}`)
    }
    expect(renderToString(createElement(Probe))).toContain("true-comfortable")
  })

  it("refleja cambios de otra pestaña vía StorageEvent", () => {
    const { result } = render()
    act(() => {
      localStorage.setItem(KEY, JSON.stringify({ v: 1, visibility: { a: false }, order: [], sizing: {}, density: "compact" }))
      window.dispatchEvent(new StorageEvent("storage", { key: KEY }))
    })
    expect(result.current.visibility.a).toBe(false)
    expect(result.current.density).toBe("compact")
  })

  describe("align", () => {
    it("preferencias v1 sin align siguen válidas y usan defaultAlign", () => {
      localStorage.setItem(KEY, JSON.stringify({ v: 1, visibility: { a: false }, order: [], sizing: {}, density: "compact" }))
      const { result } = render([{ id: "a" }, { id: "b", defaultAlign: "end" as const }])
      expect(result.current.visibility.a).toBe(false)
      expect(result.current.density).toBe("compact")
      expect(result.current.align).toEqual({ b: "end" })
    })

    it("fusiona con defaults e ignora ids desconocidos y valores inválidos", () => {
      localStorage.setItem(
        KEY,
        JSON.stringify({ v: 1, align: { a: "start", b: "diagonal", zz: "end", c: 3 } }),
      )
      const { result } = render([{ id: "a" }, { id: "b", defaultAlign: "end" as const }, { id: "c" }])
      expect(result.current.align).toEqual({ a: "start", b: "end" })
    })

    it("setAlign persiste sin pisar otras preferencias y reset lo limpia", () => {
      const { result } = render()
      act(() => {
        result.current.setDensity("compact")
        result.current.setAlign("a", "start")
        result.current.setAlign("c", "end")
      })
      expect(result.current.align).toEqual({ a: "start", c: "end" })
      const saved = JSON.parse(localStorage.getItem(KEY)!)
      expect(saved.align).toEqual({ a: "start", c: "end" })
      expect(saved.density).toBe("compact")
      act(() => result.current.reset())
      expect(result.current.align).toEqual({})
      expect(localStorage.getItem(KEY)).toBeNull()
    })
  })
})
