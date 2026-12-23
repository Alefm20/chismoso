import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { SearchLaunch } from "@/lib/api/search-types"
import { SearchActivityTray, describeLaunch, SEARCH_LAUNCHED_EVENT } from "./search-activity-tray"

const getSearchActivity = vi.fn()
const refresh = vi.fn()
vi.mock("@/server-actions/search", () => ({
  getSearchActivity: () => getSearchActivity(),
}))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }))
vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

const NOW = new Date("2026-11-23T03:41:00Z")

function launch(overrides: Partial<SearchLaunch>): SearchLaunch {
  return {
    key: "r1",
    searchDefinitionId: "d1",
    name: "Restaurantes en Madrid",
    trigger: "MANUAL",
    startedAt: "2026-11-23T03:40:48Z",
    finishedAt: null,
    status: "RUNNING",
    total: 2,
    finished: 1,
    failed: 0,
    noConnector: 0,
    newCount: 3,
    currentSource: "OpenStreetMap",
    errors: [],
    ...overrides,
  }
}

const ok = (data: SearchLaunch[]) => ({ data, error: null })

// Deja que se resuelvan las promesas de la consulta y avanza el reloj.
async function tick(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
}

describe("describeLaunch", () => {
  it("describe la fuente en curso y el avance", () => {
    expect(describeLaunch(launch({}))).toBe("Consultando OpenStreetMap… 1 de 2 fuentes")
    expect(describeLaunch(launch({ total: 1, finished: 0 }))).toBe("Consultando OpenStreetMap…")
    expect(describeLaunch(launch({ status: "COMPLETED", finished: 2, newCount: 14 }))).toBe(
      "Terminada · 14 nuevas",
    )
    expect(
      describeLaunch(
        launch({ status: "FAILED", finished: 1, total: 1, errors: [{ source: "OpenStreetMap", message: "timeout" }] }),
      ),
    ).toBe("Falló: timeout (OpenStreetMap)")
  })
})

describe("SearchActivityTray", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    vi.setSystemTime(NOW)
    getSearchActivity.mockReset()
    refresh.mockReset()
    window.localStorage.clear()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it("muestra la barra de progreso con la descripción", async () => {
    getSearchActivity.mockResolvedValue(ok([launch({})]))
    render(<SearchActivityTray />)
    await tick()
    const bar = screen.getByRole("progressbar", { name: /Restaurantes en Madrid/ })
    expect(bar.getAttribute("aria-valuenow")).toBe("50")
    expect(screen.getByText("Consultando OpenStreetMap… 1 de 2 fuentes")).toBeTruthy()
  })

  it("regresión: si la búsqueda falla en el worker, lo notifica y no se oculta sola", async () => {
    getSearchActivity
      .mockResolvedValueOnce(ok([launch({ total: 1, finished: 0, newCount: 0 })]))
      .mockResolvedValue(
        ok([
          launch({
            total: 1,
            finished: 1,
            failed: 1,
            newCount: 0,
            status: "FAILED",
            currentSource: null,
            finishedAt: "2026-11-23T03:42:00Z",
            errors: [{ source: "OpenStreetMap", message: "The operation was aborted due to timeout" }],
          }),
        ]),
      )
    render(<SearchActivityTray />)
    await tick()
    expect(screen.getByText("Consultando OpenStreetMap…")).toBeTruthy()

    await tick(3000)
    expect(screen.getByRole("alert").textContent).toMatch(/aborted due to timeout/)
    expect(refresh).toHaveBeenCalled()

    await tick(30_000)
    expect(screen.getByRole("alert")).toBeTruthy()
  })

  it("el éxito muestra las nuevas y se oculta solo", async () => {
    getSearchActivity
      .mockResolvedValueOnce(ok([launch({})]))
      .mockResolvedValue(
        ok([launch({ status: "COMPLETED", finished: 2, newCount: 14, finishedAt: "2026-11-23T03:41:02Z" })]),
      )
    render(<SearchActivityTray />)
    await tick()
    await tick(3000)
    expect(screen.getByText("Terminada · 14 nuevas")).toBeTruthy()
    await tick(9000)
    expect(screen.queryByText("Terminada · 14 nuevas")).toBeNull()
  })

  it("cerrar una notificación la recuerda", async () => {
    const failed = launch({
      status: "FAILED",
      finished: 2,
      failed: 1,
      finishedAt: "2026-11-23T03:40:58Z",
      errors: [{ source: "OpenStreetMap", message: "timeout" }],
    })
    getSearchActivity.mockResolvedValue(ok([failed]))
    const { unmount } = render(<SearchActivityTray />)
    await tick()
    fireEvent.click(screen.getByRole("button", { name: /Cerrar notificación/ }))
    expect(screen.queryByRole("alert")).toBeNull()
    unmount()

    render(<SearchActivityTray />)
    await tick()
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("si la API falla, no rompe y vuelve a intentarlo", async () => {
    getSearchActivity.mockRejectedValueOnce(new Error("network")).mockResolvedValue(ok([launch({})]))
    render(<SearchActivityTray />)
    await tick()
    expect(screen.queryByRole("progressbar")).toBeNull()
    await tick(20_000)
    expect(screen.getByRole("progressbar")).toBeTruthy()
  })

  it("al lanzar desde la web consulta enseguida", async () => {
    getSearchActivity.mockResolvedValueOnce(ok([])).mockResolvedValue(ok([launch({})]))
    render(<SearchActivityTray />)
    await tick()
    expect(screen.queryByRole("progressbar")).toBeNull()
    window.dispatchEvent(new Event(SEARCH_LAUNCHED_EVENT))
    await tick()
    expect(screen.getByRole("progressbar")).toBeTruthy()
  })
})
