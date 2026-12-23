import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import type { ApplicationArtifact, SubmissionAttempt } from "@/lib/api/application-package-types"

const markAttemptPresented = vi.fn<(a: string, t: string, c?: string) => Promise<{ error: string | null }>>(async () => ({ error: null }))
vi.mock("@/server-actions/applications", () => ({ markAttemptPresented }))
const refresh = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }))
const toast = { success: vi.fn(), error: vi.fn() }
vi.mock("sonner", () => ({ toast }))

const { ArtifactsList, AttemptsList, FormPackage } = await import("./application-package-sections")
const { currentChannel } = await import("@/lib/api/application-package-types")

const A = "11111111-1111-4111-8111-111111111111"
const art = (over: Partial<ApplicationArtifact>): ApplicationArtifact => ({
  id: "33333333-3333-4333-8333-333333333333", applicationId: A, kind: "CV_PDF", version: 2, sha256: "ab".repeat(32),
  content: null, storageKey: "k", filename: "cv.pdf", provenance: null, approvedAt: null, createdAt: "2026-11-30T10:00:00Z", ...over,
})
const attempt = (over: Partial<SubmissionAttempt>): SubmissionAttempt => ({
  id: "44444444-4444-4444-8444-444444444444", applicationId: A, channel: "FORM", status: "PREPARED", outreachDraftId: null,
  gmailMessageId: null, atsConfirmationMessageId: null, evidence: null, createdAt: "2026-11-30T10:00:00Z", updatedAt: "2026-11-30T10:00:00Z", ...over,
})

afterEach(() => { cleanup(); vi.clearAllMocks() })

describe("ArtifactsList", () => {
  it("lista tipo, versión, hash corto y enlace de descarga por el proxy", () => {
    render(<ArtifactsList applicationId={A} artifacts={[art({}), art({ id: "55555555-5555-4555-8555-555555555555", kind: "COMMON_ANSWERS", version: 1, content: "x", storageKey: null })]} />)
    expect(screen.getByText("CV (PDF)")).toBeTruthy()
    expect(screen.getByText("v2")).toBeTruthy()
    expect(screen.getAllByText(/abababababab/).length).toBeGreaterThan(0)
    const link = screen.getAllByRole("link", { name: /Descargar/ })[0]
    expect(link.getAttribute("href")).toBe(`/api/applications/${A}/artifacts/33333333-3333-4333-8333-333333333333/file`)
  })
  it("vacío: lo explica", () => {
    render(<ArtifactsList applicationId={A} artifacts={[]} />)
    expect(screen.getByText("Aún no hay documentos")).toBeTruthy()
  })
})

describe("AttemptsList", () => {
  it("muestra estado y evidencia (id de Gmail o confirmación del ATS)", () => {
    render(<AttemptsList attempts={[attempt({ channel: "EMAIL", status: "SENT", gmailMessageId: "gm-1" }), attempt({ id: "66666666-6666-4666-8666-666666666666", status: "PRESENTED_UNVERIFIED" })]} />)
    expect(screen.getByText("Enviado")).toBeTruthy()
    expect(screen.getByText(/gm-1/)).toBeTruthy()
    expect(screen.getByText("Presentado, sin confirmación")).toBeTruthy()
  })
  it("vacío: lo explica", () => {
    render(<AttemptsList attempts={[]} />)
    expect(screen.getByText("Aún no hay intentos")).toBeTruthy()
  })
})

describe("currentChannel", () => {
  it("es el canal del intento vivo más reciente; los sustituidos no cuentan; sin intentos, null", () => {
    expect(currentChannel([])).toBeNull()
    expect(currentChannel([attempt({ channel: "EMAIL", createdAt: "2026-12-01T10:00:00Z" }), attempt({ id: "55555555-5555-4555-8555-555555555555", channel: "FORM", createdAt: "2026-11-30T10:00:00Z" })])).toBe("EMAIL")
    expect(currentChannel([attempt({ channel: "FORM", status: "SUPERSEDED", createdAt: "2026-12-01T10:00:00Z" }), attempt({ channel: "EMAIL", createdAt: "2026-11-30T10:00:00Z" })])).toBe("EMAIL")
    expect(currentChannel([attempt({ channel: "FORM", status: "SUPERSEDED" })])).toBeNull()
  })

  it("etiqueta el estado sustituido", () => {
    render(<AttemptsList attempts={[attempt({ status: "SUPERSEDED" })]} />)
    expect(screen.getByText("Sustituido")).toBeTruthy()
  })
})

describe("FormPackage", () => {
  const props = { applicationId: A, offerUrl: "https://acme.test/jobs/1", attempt: attempt({}), artifacts: [art({}), art({ id: "77777777-7777-4777-8777-777777777777", kind: "COMMON_ANSWERS", content: "Años de experiencia: 5", provenance: { source: "perfil confirmado" }, storageKey: null })] }

  it("botón al enlace de la oferta (nueva pestaña, sin referrer) y respuestas con su procedencia", () => {
    render(<FormPackage {...props} />)
    const link = screen.getByRole("link", { name: /Abrir la oferta/ })
    expect(link.getAttribute("href")).toBe("https://acme.test/jobs/1")
    expect(link.getAttribute("rel")).toContain("noopener")
    expect(link.getAttribute("rel")).toContain("noreferrer")
    expect(screen.getByText(/Años de experiencia: 5/)).toBeTruthy()
    expect(screen.getByText(/perfil confirmado/)).toBeTruthy()
  })

  it("oferta con enlace no seguro: sin botón", () => {
    render(<FormPackage {...props} offerUrl="javascript:alert(1)" />)
    expect(screen.queryByRole("link", { name: /Abrir la oferta/ })).toBeNull()
  })

  it("«Marcar presentada» llama a la acción (con la confirmación del ATS si la hay) y refresca", async () => {
    render(<FormPackage {...props} />)
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Marcar presentada" })) })
    expect(markAttemptPresented).toHaveBeenCalledWith(A, "44444444-4444-4444-8444-444444444444", undefined)
    expect(refresh).toHaveBeenCalled()
    fireEvent.change(screen.getByLabelText(/Id del correo de confirmación/), { target: { value: "ats-123" } })
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Marcar presentada" })) })
    expect(markAttemptPresented).toHaveBeenLastCalledWith(A, "44444444-4444-4444-8444-444444444444", "ats-123")
  })

  it("si ya está presentada no ofrece marcarla; sin intento FORM, lo dice", () => {
    const { rerender } = render(<FormPackage {...props} attempt={attempt({ status: "PRESENTED_UNVERIFIED" })} />)
    expect(screen.queryByRole("button", { name: "Marcar presentada" })).toBeNull()
    expect(within(screen.getByTestId("form-package")).getByText(/sin confirmación/i)).toBeTruthy()
    rerender(<FormPackage {...props} attempt={null} />)
    expect(screen.getByText(/no hay paquete de formulario/i)).toBeTruthy()
  })

  it("S11b: sin intento por formulario no afirma que haya correo de contacto", () => {
    render(<FormPackage {...props} attempt={null} />)
    expect(screen.queryByText(/hay correo de contacto/i)).toBeNull()
  })

  it("S11c: un intento por correo no muestra paquete ni «Marcar presentada»", () => {
    render(<FormPackage {...props} attempt={attempt({ channel: "EMAIL" })} />)
    expect(screen.queryByRole("button", { name: "Marcar presentada" })).toBeNull()
    expect(screen.queryByTestId("form-package")).toBeNull()
  })
})
