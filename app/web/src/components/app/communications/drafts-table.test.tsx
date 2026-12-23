import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { OutreachDraft } from "@/lib/api/communication-types"

const sendDraft = vi.fn<(id: string) => Promise<{ error: string | null; attemptId?: string }>>()
const resolveSendAttempt = vi.fn<(id: string, o: string) => Promise<{ error: string | null; actuallySent?: boolean }>>(async () => ({ error: null }))
vi.mock("@/server-actions/communications", () => ({
  approveDraft: vi.fn(), rejectApproval: vi.fn(), reviseDraft: vi.fn(), getDraftEvents: vi.fn(async () => ({ data: [], error: null })),
  sendDraft, resolveSendAttempt,
}))
const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn(), info: vi.fn() }
vi.mock("sonner", () => ({ toast }))

const { DraftsTable } = await import("./drafts-table")

const draft = {
  id: "d1", targetType: "COMPANY_TARGET", jobOpportunityId: null, jobOpportunity: null, companyTargetId: "t", companyTarget: { id: "t", company: { name: "Acme" } },
  recipientChannelId: "r", recipientChannel: { id: "r", companyId: "c", type: "EMAIL", value: "ana@acme.com", personName: null, role: null },
  subject: "Hola", body: "b", attachments: [], citedFactIds: [], citedEvidenceIds: [], contentHash: "h", version: 1, status: "APPROVED", previousVersionId: null,
  approvals: [{ id: "ap", draftId: "d1", approvedHash: "h", approvedRecipient: "ana@acme.com", channel: "DASHBOARD", usedAt: null, expiresAt: "2999-01-01T00:00:00Z", createdAt: "" }],
  createdAt: "", updatedAt: "",
} as unknown as OutreachDraft

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("DraftsTable · resultado desconocido", () => {
  it("un envío directo con 502 ofrece Salió / No salió desde el propio borrador", async () => {
    sendDraft.mockResolvedValueOnce({ error: "No se sabe si el correo salió.", attemptId: "a-1" })
    render(<DraftsTable drafts={[draft]} />)
    fireEvent.click(screen.getByRole("button", { name: "Acciones" }))
    await act(async () => {
      fireEvent.click(await screen.findByRole("menuitem", { name: "Enviar" }))
    })
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Salió" }))
    })
    expect(resolveSendAttempt).toHaveBeenCalledWith("a-1", "SENT")
  })
})
