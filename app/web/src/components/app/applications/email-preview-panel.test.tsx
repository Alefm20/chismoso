import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { EmailPreview } from "@/lib/api/application-package-types"

const changeEmailTemplate = vi.fn<(a: string, d: string, k: string) => Promise<{ error: string | null; draftId?: string }>>(async () => ({ error: null, draftId: "d2" }))
const approveApplicationEmail = vi.fn<(a: string, d: string) => Promise<{ error: string | null }>>(async () => ({ error: null }))
const sendApplicationEmail = vi.fn<(a: string, d: string) => Promise<{ error: string | null; queued?: unknown }>>(async () => ({ error: null }))
vi.mock("@/server-actions/applications", () => ({ changeEmailTemplate, approveApplicationEmail, sendApplicationEmail }))
const refresh = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }))
const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
vi.mock("sonner", () => ({ toast }))

const { EmailPreviewPanel } = await import("./email-preview-panel")

const TEMPLATES = [
  { key: "executive", label: "Ejecutiva", version: 1, isDefault: false },
  { key: "tech", label: "Tecnológica", version: 1, isDefault: false },
  { key: "corporate", label: "Corporativa clásica", version: 1, isDefault: false },
  { key: "creative", label: "Creativa", version: 1, isDefault: false },
  { key: "minimal", label: "Minimalista", version: 1, isDefault: true },
] as const
const A = "11111111-1111-4111-8111-111111111111"
const D = "22222222-2222-4222-8222-222222222222"
const preview: EmailPreview = {
  draftId: D, status: "DRAFT", templateKey: "tech", templateVersion: 1,
  suggested: { key: "tech", reason: "Puesto tecnológico: plantilla tecnológica." },
  subject: "Candidatura Backend", html: "<p>Hola</p>", text: "Hola",
  attachment: { artifactId: "x", sha256: "a".repeat(64), filename: "CV_Ana_Acme_Backend.pdf" },
  templates: [...TEMPLATES],
}
const base = { applicationId: A, recipient: "rrhh@acme.test", approved: false }

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe("EmailPreviewPanel", () => {
  it("muestra la vista previa en un iframe aislado, el motivo del agente y el adjunto con su nombre", () => {
    render(<EmailPreviewPanel {...base} preview={preview} />)
    const frame = screen.getByTitle("Vista previa del correo")
    expect(frame.getAttribute("sandbox")).toBe("")
    expect(frame.getAttribute("srcdoc")).toBe("<p>Hola</p>")
    expect(screen.getByText(/Puesto tecnológico/)).toBeTruthy()
    expect(screen.getByText(/CV_Ana_Acme_Backend\.pdf/)).toBeTruthy()
    expect(screen.getByText(/rrhh@acme\.test/)).toBeTruthy()
  })

  it("ofrece las 5 plantillas; la actual está pulsada y la sugerida marcada", () => {
    render(<EmailPreviewPanel {...base} preview={preview} />)
    const group = screen.getByRole("group", { name: "Plantilla del correo" })
    expect(group.querySelectorAll("button")).toHaveLength(5)
    expect(screen.getByRole("button", { name: /Tecnológica/ }).getAttribute("aria-pressed")).toBe("true")
    expect(screen.getByRole("button", { name: /Creativa/ }).getAttribute("aria-pressed")).toBe("false")
    expect(screen.getByText("Sugerida")).toBeTruthy()
  })

  it("cambiar de plantilla revisa el borrador y refresca (la aprobación se rehace)", async () => {
    render(<EmailPreviewPanel {...base} preview={preview} approved />)
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: /Creativa/ })) })
    expect(changeEmailTemplate).toHaveBeenCalledWith(A, D, "creative")
    expect(refresh).toHaveBeenCalled()
    expect(toast.success).toHaveBeenCalled()
  })

  it("tras el envío muestra «Enviado» con la fecha y no ofrece Aprobar ni Enviar (ni cambiar de plantilla)", () => {
    render(<EmailPreviewPanel {...base} preview={preview} approved sentAt="2026-12-01T10:30:00Z" />)
    expect(screen.getByText("Enviado")).toBeTruthy()
    expect(screen.getByTestId("sent-at").textContent).toMatch(/2026|01\/12|1 dic/)
    expect(screen.queryByRole("button", { name: "Enviar" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Aprobar este correo" })).toBeNull()
    expect(screen.queryByText("Aprobado")).toBeNull()
    for (const b of screen.getByRole("group", { name: "Plantilla del correo" }).querySelectorAll("button")) expect((b as HTMLButtonElement).disabled).toBe(true)
  })

  it("S12: con envío muestra «Ya enviada el …» y el correo realmente enviado en un iframe aislado, sin selector ni Aprobar/Enviar", () => {
    const sentEmail = { sent: true as const, sentAt: "2026-12-01T10:30:00Z", draftId: D, recipient: "otro@acme.test", reconstructed: true, subject: "Candidatura enviada", templateKey: "tech", html: "<p>Lo enviado</p>", text: "Lo enviado", attachment: preview.attachment }
    render(<EmailPreviewPanel {...base} preview={null} sentAt={sentEmail.sentAt} sentEmail={sentEmail} approved />)
    expect(screen.getByTestId("sent-at").textContent).toMatch(/^Ya enviada el .*2026|Ya enviada el .*dic/)
    const frame = screen.getByTitle("Correo enviado")
    expect(frame.getAttribute("sandbox")).toBe("")
    expect(frame.getAttribute("srcdoc")).toBe("<p>Lo enviado</p>")
    expect(screen.getByText("Candidatura enviada")).toBeTruthy()
    expect(screen.getByText("otro@acme.test")).toBeTruthy()
    expect(screen.queryByText(/No se puede mostrar el diseño exacto/)).toBeNull()
    expect(screen.getByText(/CV_Ana_Acme_Backend\.pdf/)).toBeTruthy()
    expect(screen.queryByRole("group", { name: "Plantilla del correo" })).toBeNull()
    expect(screen.queryByRole("button")).toBeNull()
    expect(screen.queryByText("Aún no hay correo preparado")).toBeNull()
  })

  it("S12: si el render del envío ya no se puede reconstruir, muestra el texto guardado", () => {
    render(<EmailPreviewPanel {...base} preview={null} sentEmail={{ sent: true, sentAt: "2026-12-01T10:30:00Z", draftId: D, recipient: null, reconstructed: false, subject: "S", templateKey: "tech", html: null, text: "Texto del correo", attachment: null }} />)
    expect(screen.getByText("Texto del correo")).toBeTruthy()
    expect(screen.getByText("No se puede mostrar el diseño exacto enviado; este es el texto.")).toBeTruthy()
    expect(screen.queryByRole("button")).toBeNull()
  })

  it("aprobar y, ya aprobado, enviar", async () => {
    const { rerender } = render(<EmailPreviewPanel {...base} preview={preview} />)
    expect(screen.queryByRole("button", { name: "Enviar" })).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Aprobar este correo" })) })
    expect(approveApplicationEmail).toHaveBeenCalledWith(A, D)
    rerender(<EmailPreviewPanel {...base} preview={preview} approved />)
    expect(screen.queryByRole("button", { name: "Aprobar este correo" })).toBeNull()
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Enviar" })) })
    expect(sendApplicationEmail).toHaveBeenCalledWith(A, D)
  })

  it("si la API rechaza, muestra el motivo y no refresca", async () => {
    approveApplicationEmail.mockResolvedValueOnce({ error: "cannot approve: attached artifact unreadable" })
    render(<EmailPreviewPanel {...base} preview={preview} />)
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Aprobar este correo" })) })
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining("unreadable"))
    expect(refresh).not.toHaveBeenCalled()
  })

  it("sin borrador: estado vacío; con error de carga: alerta", () => {
    const { rerender } = render(<EmailPreviewPanel {...base} preview={null} />)
    expect(screen.getByText("Aún no hay correo preparado")).toBeTruthy()
    rerender(<EmailPreviewPanel {...base} preview={null} error="boom" />)
    expect(screen.getByRole("alert").textContent).toContain("boom")
  })
})
