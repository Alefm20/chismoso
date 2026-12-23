import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import type { QueuedSendView } from "@/lib/api/send-types"

const cancelQueuedSend = vi.fn<(id: string) => Promise<{ error: string | null }>>(async () => ({ error: null }))
const resolveSendAttempt = vi.fn<(id: string, o: string) => Promise<{ error: string | null; actuallySent?: boolean }>>(async () => ({ error: null }))
vi.mock("@/server-actions/communications", () => ({ cancelQueuedSend, resolveSendAttempt }))
const toast = { success: vi.fn(), error: vi.fn(), warning: vi.fn() }
vi.mock("sonner", () => ({ toast }))

const { SendQueuePanel } = await import("./send-queue-panel")

const base: QueuedSendView = {
  id: "q1", draftId: "d1", status: "QUEUED", notBefore: "2026-12-07T08:00:00.000Z", queuedAt: "2026-12-05T10:00:00Z",
  reason: "rate_limited_daily", attempts: 0, cancelReason: null, lastError: null, subject: "Hola Acme", recipient: "ana@acme.com", attemptId: null,
}
const items: QueuedSendView[] = [
  base,
  { ...base, id: "q2", status: "CANCELLED", subject: "Cancelado", cancelReason: "do_not_contact" },
  { ...base, id: "q3", status: "SENT", subject: "Enviado ya" },
  { ...base, id: "q4", status: "UNKNOWN_OUTCOME", subject: "Dudoso", attemptId: "a1" },
]

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("SendQueuePanel", () => {
  it("abre en «Resultado desconocido» si hay alguno y ofrece Salió / No salió", async () => {
    render(<SendQueuePanel items={items} timeZone="Europe/Madrid" />)
    const row = within(screen.getByText("Dudoso").closest("li")!)
    await act(async () => {
      fireEvent.click(row.getByRole("button", { name: "Salió" }))
    })
    expect(resolveSendAttempt).toHaveBeenCalledWith("a1", "SENT")
    await act(async () => {
      fireEvent.click(row.getByRole("button", { name: "No salió" }))
    })
    expect(resolveSendAttempt).toHaveBeenCalledWith("a1", "NOT_SENT")
  })

  it("409 «sí salió» se avisa como aviso, no como error genérico", async () => {
    resolveSendAttempt.mockResolvedValueOnce({ error: "El correo sí salió: aparece en Enviados de Gmail.", actuallySent: true })
    render(<SendQueuePanel items={items} timeZone="Europe/Madrid" />)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "No salió" }))
    })
    expect(toast.warning).toHaveBeenCalledWith(expect.stringContaining("sí salió"))
    expect(toast.error).not.toHaveBeenCalled()
  })

  it("503 «Gmail no responde» se muestra como error", async () => {
    resolveSendAttempt.mockResolvedValueOnce({ error: "Gmail no responde, prueba luego." })
    render(<SendQueuePanel items={items} timeZone="Europe/Madrid" />)
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "No salió" }))
    })
    expect(toast.error).toHaveBeenCalledWith("Gmail no responde, prueba luego.")
  })

  it("en cola muestra «Sale el …» y cancelar pide confirmación con diálogo", async () => {
    render(<SendQueuePanel items={items} timeZone="Europe/Madrid" />)
    fireEvent.mouseDown(screen.getByRole("tab", { name: /^En cola/ }))
    fireEvent.click(screen.getByRole("tab", { name: /^En cola/ }))
    expect(await screen.findByText(/Sale el .*09:00/)).toBeTruthy()
    expect(screen.getByText(/En cola por: límite diario de primeros contactos/)).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Cancelar envío" }))
    expect(cancelQueuedSend).not.toHaveBeenCalled()
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: "Sí, cancelar envío" }))
    })
    expect(cancelQueuedSend).toHaveBeenCalledWith("q1")
  })

  it("cancelados muestran su motivo", async () => {
    render(<SendQueuePanel items={items} timeZone="Europe/Madrid" />)
    fireEvent.mouseDown(screen.getByRole("tab", { name: /^Cancelados/ }))
    fireEvent.click(screen.getByRole("tab", { name: /^Cancelados/ }))
    expect(await screen.findByText(/lista de no contactar/)).toBeTruthy()
  })

  it("con la parada de emergencia avisa de que la cola está en pausa", () => {
    render(<SendQueuePanel items={[base]} timeZone="Europe/Madrid" killSwitch />)
    expect(screen.getByText(/la cola está en pausa/)).toBeTruthy()
  })

  it("sin parada no lo dice", () => {
    render(<SendQueuePanel items={[base]} timeZone="Europe/Madrid" />)
    expect(screen.queryByText(/la cola está en pausa/)).toBeNull()
  })

  it("un resultado desconocido sin attemptId no ofrece botones y pide recargar", () => {
    render(<SendQueuePanel items={[{ ...base, id: "q9", status: "UNKNOWN_OUTCOME", subject: "Sin intento", attemptId: null }]} timeZone="Europe/Madrid" />)
    const row = within(screen.getByText("Sin intento").closest("li")!)
    expect(row.queryByRole("button", { name: "Salió" })).toBeNull()
    expect(row.getByText(/recarga la página/)).toBeTruthy()
  })

  it("una cola vacía mantiene el ancla de los avisos", () => {
    const { container } = render(<SendQueuePanel items={[]} timeZone="Europe/Madrid" />)
    expect(container.querySelector("#cola-de-envios")).toBeTruthy()
    expect(screen.getByText("No hay envíos en cola.")).toBeTruthy()
  })
})
