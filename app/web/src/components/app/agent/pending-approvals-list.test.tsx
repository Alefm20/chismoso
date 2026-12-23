import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { ProposalBlockData } from "@/lib/api/assistant-types"

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const confirmProposal = vi.fn(async (id: string) => ({ data: { id, tool: "create_company_target", summary: "x", risk: "write", status: "CONFIRMED", expiresAt: null, error: null }, error: null }))
const rejectProposal = vi.fn()
vi.mock("@/server-actions/assistant", () => ({ confirmProposal, rejectProposal }))

const { PendingApprovalsList } = await import("./pending-approvals-list")

const proposal = (over: Partial<ProposalBlockData>): ProposalBlockData => ({
  id: "p1", tool: "create_company_target", summary: "Crear objetivo para Acme", risk: "write",
  status: "PENDING", expiresAt: null, error: null, ...over,
})

afterEach(cleanup)

describe("PendingApprovalsList", () => {
  it("muestra las acciones propuestas con Confirmar / Rechazar", () => {
    render(<PendingApprovalsList drafts={[]} proposals={[proposal({})]} />)
    expect(screen.getByText("Crear objetivo para Acme")).toBeTruthy()
    expect((screen.getByRole("button", { name: /Confirmar/ }) as HTMLButtonElement).disabled).toBe(false)
    expect(screen.getByRole("button", { name: /Rechazar/ })).toBeTruthy()
  })

  it("una propuesta de CV no se confirma aquí: remite al asistente", () => {
    render(<PendingApprovalsList drafts={[]} proposals={[proposal({ id: "p2", tool: "resume_version", summary: "CV para Beta" })]} />)
    expect((screen.getByRole("button", { name: /Confirmar/ }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole("link", { name: "asistente" }).getAttribute("href")).toBe("/assistant")
  })

  it("sin nada pendiente lo dice", () => {
    render(<PendingApprovalsList drafts={[]} />)
    expect(screen.getByText(/No hay borradores ni acciones/)).toBeTruthy()
  })

  it("Confirmar llama a la server action con el id de la propuesta", async () => {
    render(<PendingApprovalsList drafts={[]} proposals={[proposal({ id: "p-77" })]} />)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Confirmar/ }))
    })
    expect(confirmProposal).toHaveBeenCalledWith("p-77")
  })
})
