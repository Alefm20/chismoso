import { act, renderHook } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"

const replace = vi.fn()
let search = ""
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
  usePathname: () => "/dashboard/interviews",
  useSearchParams: () => new URLSearchParams(search),
}))

import { useUrlState } from "./use-url-state"

const schema = {
  view: { default: "month", parse: (r: string) => (["week", "month", "year"].includes(r) ? r : undefined) },
  date: { default: "", parse: (r: string) => (/^\d{4}-\d{2}-\d{2}$/.test(r) ? r : undefined) },
}

beforeEach(() => {
  replace.mockClear()
  search = ""
})

describe("useUrlState", () => {
  it("devuelve defaults sin parámetros y normaliza los inválidos", () => {
    search = "view=bad"
    const { result } = renderHook(() => useUrlState(schema))
    expect(result.current[0]).toEqual({ view: "month", date: "" })
  })
  it("lee valores válidos", () => {
    search = "view=week&date=2026-12-03"
    const { result } = renderHook(() => useUrlState(schema))
    expect(result.current[0]).toEqual({ view: "week", date: "2026-12-03" })
  })
  it("escribe con replace conservando otros parámetros", () => {
    search = "q=hola&view=week"
    const { result } = renderHook(() => useUrlState(schema))
    act(() => result.current[1]({ date: "2026-12-03" }))
    expect(replace).toHaveBeenCalledWith("/dashboard/interviews?q=hola&view=week&date=2026-12-03", { scroll: false })
  })
  it("borra los que vuelven al default", () => {
    search = "q=hola&view=week"
    const { result } = renderHook(() => useUrlState(schema))
    act(() => result.current[1]({ view: "month" }))
    expect(replace).toHaveBeenCalledWith("/dashboard/interviews?q=hola", { scroll: false })
  })
  it("sin parámetros deja solo el pathname", () => {
    search = "view=week"
    const { result } = renderHook(() => useUrlState(schema))
    act(() => result.current[1]({ view: "month" }))
    expect(replace).toHaveBeenCalledWith("/dashboard/interviews", { scroll: false })
  })
  it("setState estable entre renders y cambios de URL, sin bucle de render", () => {
    let renders = 0
    const { result, rerender } = renderHook(() => {
      renders++
      return useUrlState({ view: { default: "month", parse: (r: string) => r } })
    })
    const set1 = result.current[1]
    const state1 = result.current[0]
    rerender()
    expect(result.current[1]).toBe(set1)
    expect(result.current[0]).toBe(state1)
    search = "view=week"
    rerender()
    expect(result.current[1]).toBe(set1)
    act(() => result.current[1]({ view: "year" }))
    expect(replace).toHaveBeenCalledWith("/dashboard/interviews?view=year", { scroll: false })
    expect(renders).toBeLessThan(6)
  })
  it("dos setState en el mismo tick no se pisan", () => {
    const { result } = renderHook(() => useUrlState(schema))
    act(() => {
      result.current[1]({ view: "week" })
      result.current[1]({ date: "2026-12-03" })
    })
    expect(replace).toHaveBeenLastCalledWith("/dashboard/interviews?view=week&date=2026-12-03", { scroll: false })
  })
  it("distingue ausente de ?k= vacío", () => {
    const s = { q: { default: "x", parse: (r: string) => r } }
    search = "q="
    expect(renderHook(() => useUrlState(s)).result.current[0]).toEqual({ q: "" })
    search = ""
    expect(renderHook(() => useUrlState(s)).result.current[0]).toEqual({ q: "x" })
  })
  it("atrás/adelante: tras una URL nueva, setState parte de ella y no de lo pendiente", () => {
    const { result, rerender } = renderHook(() => useUrlState(schema))
    act(() => result.current[1]({ view: "week" }))
    search = "view=year&date=2026-01-02"
    rerender()
    replace.mockClear()
    act(() => result.current[1]({ view: "month" }))
    expect(replace).toHaveBeenCalledWith("/dashboard/interviews?date=2026-01-02", { scroll: false })
  })
  it("el pendiente sobrevive a un render urgente intermedio sin cambio de URL", async () => {
    const { result, rerender } = renderHook(() => useUrlState(schema))
    act(() => result.current[1]({ view: "week" }))
    await Promise.resolve()
    rerender()
    act(() => result.current[1]({ date: "2026-12-03" }))
    expect(replace).toHaveBeenLastCalledWith("/dashboard/interviews?view=week&date=2026-12-03", { scroll: false })
  })
  it("un replace que no cambia la URL no contamina el setState posterior", () => {
    search = "view=week"
    const { result, rerender } = renderHook(() => useUrlState(schema))
    act(() => result.current[1]({ view: "week" })) // sin cambio real
    rerender()
    act(() => result.current[1]({ date: "2026-12-03" }))
    expect(replace).toHaveBeenLastCalledWith("/dashboard/interviews?view=week&date=2026-12-03", { scroll: false })
    act(() => result.current[1]({ view: "month" })) // default: pendiente lleva date
    expect(replace).toHaveBeenLastCalledWith("/dashboard/interviews?date=2026-12-03", { scroll: false })
  })
  it("atrás/adelante: tras una URL nueva, setState parte de ella y no de lo pendiente", () => {
    const { result, rerender } = renderHook(() => useUrlState(schema))
    act(() => result.current[1]({ view: "week" }))
    search = "view=year&date=2026-01-02"
    rerender()
    replace.mockClear()
    act(() => result.current[1]({ view: "month" }))
    expect(replace).toHaveBeenCalledWith("/dashboard/interviews?date=2026-01-02", { scroll: false })
  })
})
