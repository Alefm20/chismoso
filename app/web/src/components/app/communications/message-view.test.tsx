import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { MessageView, buildEmailSrcDoc } from "./message-view"
import { messageDetail } from "./fixtures.test-utils"
import * as actions from "@/server-actions/mail"

const push = vi.fn()
const refresh = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, refresh, replace: vi.fn() }) }))
vi.mock("@/server-actions/mail", () => ({ markMessageRead: vi.fn(async () => ({ error: null })) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

afterEach(() => {
  cleanup()
  vi.mocked(actions.markMessageRead).mockClear()
  push.mockClear()
})

const search = { filter: "all" as const, contact: "c1", message: "m1" }

describe("MessageView", () => {
  it("aísla bodyHtml en un iframe sandbox sin allow-scripts ni allow-same-origin", () => {
    const html = '<p>Hola</p><script>alert(1)</script><img src="https://tracker.example/p.gif">'
    const { container } = render(
      <MessageView message={messageDetail({ bodyHtml: html, readAt: "2026-11-19T11:00:00Z" })} search={search} />,
    )
    const iframe = screen.getByTitle("Contenido del mensaje") as HTMLIFrameElement
    expect(iframe.tagName).toBe("IFRAME")
    expect(iframe.getAttribute("sandbox")).toBe("")
    expect(iframe.getAttribute("sandbox")).not.toMatch(/allow-scripts|allow-same-origin/)
    expect(iframe.getAttribute("srcdoc")).toContain("Content-Security-Policy")
    expect(iframe.getAttribute("srcdoc")).toContain("<p>Hola</p>")
    // Nada del HTML del correo llega al documento principal.
    expect(container.querySelector("script")).toBeNull()
    expect(container.querySelector("img")).toBeNull()
  })

  it("sin HTML muestra el texto plano, sin iframe", () => {
    render(<MessageView message={messageDetail({ readAt: "2026-11-19T11:00:00Z" })} search={search} />)
    expect(screen.queryByTitle("Contenido del mensaje")).toBeNull()
    expect(screen.getByText("Texto plano")).toBeTruthy()
  })

  it("al abrir un no leído lo marca leído una vez y pone el foco en el asunto", async () => {
    render(<MessageView message={messageDetail()} search={search} />)
    await waitFor(() => expect(actions.markMessageRead).toHaveBeenCalledWith("m1", true))
    expect(actions.markMessageRead).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Entrevista" }))
    await waitFor(() => expect(refresh).toHaveBeenCalled())
  })

  it("no vuelve a marcar un mensaje ya leído y permite marcarlo como no leído", async () => {
    render(<MessageView message={messageDetail({ readAt: "2026-11-19T11:00:00Z" })} search={search} />)
    expect(actions.markMessageRead).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: /Marcar como no leído/ }))
    await waitFor(() => expect(actions.markMessageRead).toHaveBeenCalledWith("m1", false))
    await waitFor(() => expect(push).toHaveBeenCalledWith("/communications?contact=c1"))
  })

  it("Responder no envía: lleva a pendientes del contacto", () => {
    render(<MessageView message={messageDetail({ readAt: "2026-11-19T11:00:00Z" })} search={search} />)
    expect(screen.getByRole("link", { name: /Responder/ }).getAttribute("href")).toBe(
      "/communications?contact=c1&filter=pending",
    )
  })

  it("elimina <meta http-equiv=refresh> en cualquier capitalización y no añade <base>", () => {
    const doc = buildEmailSrcDoc(
      '<META HTTP-EQUIV="Refresh" content="0;url=https://evil.example"><p>a</p>' +
        "<meta http-equiv='refresh' content='1'><meta\nhttp-equiv=refresh content=2>",
    )
    expect(doc).not.toMatch(/refresh/i)
    expect(doc).not.toMatch(/<base/i)
    expect(doc).toContain("<p>a</p>")
  })
})
