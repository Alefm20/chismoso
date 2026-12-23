import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import * as actions from "@/server-actions/mail"
import { MessageList } from "./message-list"
import { message } from "./fixtures.test-utils"

vi.mock("@/server-actions/mail", () => ({ listContactMessages: vi.fn() }))

afterEach(cleanup)

describe("MessageList", () => {
  it("marca no leídos en negrita, muestra sentVia, adjuntos y enlaza al mensaje", () => {
    render(
      <MessageList
        contactId="c1"
        search={{ filter: "all", contact: "c1" }}
        initialPage={{
          items: [
            message(),
            message({
              id: "m2",
              direction: "OUTBOUND",
              sentVia: "MANUAL_GMAIL",
              readAt: null,
              hasAttachments: true,
              subject: "CV",
            }),
          ],
          nextCursor: null,
        }}
      />,
    )
    const rows = screen.getAllByRole("link")
    expect(rows[0].getAttribute("data-unread")).toBe("true")
    expect(rows[0].className).toContain("font-semibold")
    expect(rows[0].getAttribute("href")).toBe("/communications?contact=c1&message=m1")
    expect(screen.getByRole("img", { name: "Recibido" })).toBeTruthy()
    // Un saliente nunca cuenta como no leído.
    expect(rows[1].getAttribute("data-unread")).toBeNull()
    expect(screen.getByRole("img", { name: "Enviado" })).toBeTruthy()
    expect(screen.getByText("Gmail")).toBeTruthy()
    expect(screen.getByRole("img", { name: "Con adjuntos" })).toBeTruthy()
  })

  it("las flechas mueven el foco entre mensajes", () => {
    render(
      <MessageList
        contactId="c1"
        search={{ filter: "all", contact: "c1" }}
        initialPage={{ items: [message(), message({ id: "m2" })], nextCursor: null }}
      />,
    )
    const rows = screen.getAllByRole("link")
    rows[0].focus()
    fireEvent.keyDown(rows[0], { key: "ArrowDown" })
    expect(document.activeElement).toBe(rows[1])
  })

  it("estado vacío", () => {
    render(<MessageList contactId="c1" search={{ filter: "all" }} initialPage={{ items: [], nextCursor: null }} />)
    expect(screen.getByText(/No hay mensajes/)).toBeTruthy()
  })
})

describe("MessageList · cargar más", () => {
  it("no duplica mensajes que ya estaban en la lista", async () => {
    vi.mocked(actions.listContactMessages).mockResolvedValueOnce({
      data: { items: [message(), message({ id: "m9", subject: "Nuevo" })], nextCursor: null },
      error: null,
    })
    render(
      <MessageList
        contactId="c1"
        search={{ filter: "all", contact: "c1" }}
        initialPage={{ items: [message()], nextCursor: "cur" }}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: "Cargar más" }))
    await waitFor(() => expect(screen.getByText("Nuevo")).toBeTruthy())
    expect(screen.getAllByRole("link")).toHaveLength(2)
  })
})
