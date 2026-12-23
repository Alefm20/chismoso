import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import type { ProposalView } from "@/lib/api/assistant-types"

const refresh = vi.hoisted(() => vi.fn())
vi.mock("next/navigation", () => ({ usePathname: () => "/agent", useRouter: () => ({ refresh, push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const confirmProposal = vi.fn()
vi.mock("@/server-actions/assistant", () => ({ confirmProposal, rejectProposal: vi.fn() }))

const { PendingApprovalsList } = await import("./pending-approvals-list")

const proposal = (id: string, over: Partial<ProposalView> = {}): ProposalView => ({
  id, tool: "x", summary: `Cambio ${id}`, risk: "write", status: "PENDING", expiresAt: "2099-01-01T00:00:00Z", error: null,
  createdAt: "2026-12-23T14:00:00Z", decidedAt: null, requestedBy: { id: "vera", name: "Vera" }, decidedBy: null,
  mine: false, canConfirm: true, canReject: true, ...over,
})

/** GET /api/assistant/proposals y /:id; las que no están en la lista dan 404, como en la API. */
let pending: ProposalView[] = []
let listStatus = 200
const fetchMock = vi.fn(async (url: string) => {
  if (listStatus !== 200) return Response.json({}, { status: listStatus })
  if (url.endsWith("/proposals")) return Response.json(pending)
  const one = pending.find((p) => url.endsWith(p.id))
  return one ? Response.json(one) : Response.json({}, { status: 404 })
})
const show = (initial: ProposalView[], permissions = ["ia.usar", "ia.aprobar"]) => {
  pending = initial
  return render(<PermissionsProvider permissions={permissions}><PendingApprovalsList initial={initial} /></PermissionsProvider>)
}
const poll = () => act(() => vi.advanceTimersByTimeAsync(16_000))

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  vi.stubGlobal("fetch", fetchMock)
  listStatus = 200
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe("bandeja de propuestas", () => {
  it("quien aprueba ve qué, quién y hasta cuándo, y que la conversación es privada", () => {
    show([proposal("p1"), proposal("p2")])
    expect(screen.getByRole("heading", { name: "Esperan tu decisión" })).toBeTruthy()
    expect(screen.getByText(/La conversación es privada/)).toBeTruthy()
    expect(screen.getAllByRole("button", { name: /Confirmar/ })).toHaveLength(2)
    expect(screen.getAllByText(/La pidió Vera/)).toHaveLength(2)
  })

  it("quien no aprueba ve las suyas, sin «Confirmar», y a quién esperan", () => {
    show([proposal("p1", { mine: true, canConfirm: false })], ["ia.usar"])
    expect(screen.getByRole("heading", { name: "Tus propuestas pendientes" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Confirmar/ })).toBeNull()
    expect(screen.getByText(/Espera a quien aprueba/)).toBeTruthy()
  })

  it("sin nada pendiente lo dice, y si llega una aparece sola y se anuncia", async () => {
    show([])
    expect(screen.getByText("No hay nada esperando")).toBeTruthy()
    pending = [proposal("p9")]
    await poll()
    expect(screen.getByText("Cambio p9")).toBeTruthy()
    expect(screen.getByTestId("anuncio").textContent).toBe("1 propuesta pendiente")
    expect(refresh).toHaveBeenCalled()
  })

  it("la que decide otra persona no desaparece sin más: explica qué pasó y se quedan las otras", async () => {
    show([proposal("p1"), proposal("p2")])
    pending = [pending[1]]
    await poll()
    expect(screen.getByText("Cambio p1")).toBeTruthy()
    expect(screen.getByText(/Ya no está pendiente/)).toBeTruthy()
    expect(screen.getAllByRole("button", { name: /Confirmar/ })).toHaveLength(1)
  })

  it("confirmar una la deja como hecha en su sitio", async () => {
    show([proposal("p1")])
    confirmProposal.mockResolvedValue({ data: proposal("p1", { status: "CONFIRMED", canConfirm: false, canReject: false }), error: null })
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: /Confirmar/ })))
    pending = []
    await poll()
    expect(confirmProposal).toHaveBeenCalledExactlyOnceWith("p1")
    expect(screen.getByText("Hecho")).toBeTruthy()
  })

  it("sin sesión deja de preguntar y lo dice", async () => {
    show([proposal("p1")])
    listStatus = 401
    await poll()
    expect(screen.getByRole("link", { name: "Volver a entrar" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Confirmar/ })).toBeNull()
    const calls = fetchMock.mock.calls.length
    await act(() => vi.advanceTimersByTimeAsync(120_000))
    expect(fetchMock.mock.calls.length).toBe(calls)
  })
})
