import { afterEach, describe, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { ContactList } from "./contact-list"
import { contact } from "./fixtures.test-utils"
import * as actions from "@/server-actions/mail"

const replace = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn(), refresh: vi.fn() }) }))
vi.mock("@/server-actions/mail", () => ({
  listMailContacts: vi.fn(async () => ({
    data: { items: [contact({ id: "c3", companyName: "Globex", email: "x@globex.com" })], nextCursor: null },
    error: null,
  })),
}))

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  replace.mockClear()
})

describe("ContactList", () => {
  it("muestra empresa, email, extracto e insignias, y resalta el seleccionado", () => {
    render(
      <ContactList
        initialPage={{
          items: [
            contact({ unreadCount: 2, pendingDrafts: 1 }),
            contact({ id: "c2", companyName: "Initech", email: "b@initech.com", lastMessage: null }),
          ],
          nextCursor: null,
        }}
        search={{ filter: "all", contact: "c2" }}
      />,
    )
    const links = screen.getAllByRole("link").filter((l) => l.hasAttribute("data-list-item"))
    expect(links[0].textContent).toContain("Acme")
    expect(links[0].textContent).toContain("ana@acme.com")
    expect(links[0].textContent).toContain("Hola — Gracias por escribir")
    expect(screen.getByLabelText("2 sin leer")).toBeTruthy()
    expect(screen.getByLabelText("1 borradores pendientes de aprobar")).toBeTruthy()
    expect(links[1].getAttribute("aria-current")).toBe("true")
    expect(links[1].getAttribute("href")).toBe("/communications?contact=c2")
  })

  it("los filtros conservan la búsqueda y marcan el activo", () => {
    render(
      <ContactList initialPage={{ items: [], nextCursor: null }} search={{ filter: "unread", q: "acme" }} />,
    )
    expect(screen.getByRole("link", { name: "No leídos" }).getAttribute("aria-current")).toBe("page")
    expect(screen.getByRole("link", { name: "Pendientes de aprobar" }).getAttribute("href")).toBe(
      "/communications?filter=pending&q=acme",
    )
    expect(screen.getByRole("link", { name: "Todos" }).getAttribute("href")).toBe("/communications?q=acme")
    expect(screen.getByText(/Ningún contacto coincide/)).toBeTruthy()
  })

  it("la búsqueda actualiza la URL con debounce", () => {
    vi.useFakeTimers()
    render(<ContactList initialPage={{ items: [], nextCursor: null }} search={{ filter: "all" }} />)
    fireEvent.change(screen.getByLabelText("Buscar contactos"), { target: { value: "glo" } })
    expect(replace).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(300))
    expect(replace).toHaveBeenCalledWith("/communications?q=glo")
  })

  it("'Cargar más' pide la siguiente página con el cursor y la añade", async () => {
    render(
      <ContactList initialPage={{ items: [contact()], nextCursor: "cur1" }} search={{ filter: "pending" }} />,
    )
    fireEvent.click(screen.getByRole("button", { name: "Cargar más" }))
    await waitFor(() => expect(screen.getByText("Globex")).toBeTruthy())
    expect(actions.listMailContacts).toHaveBeenCalledWith({ q: undefined, filter: "pending", cursor: "cur1" })
    expect(screen.queryByRole("button", { name: "Cargar más" })).toBeNull()
  })

  it("estado vacío sin filtros invita a sincronizar", () => {
    render(<ContactList initialPage={{ items: [], nextCursor: null }} search={{ filter: "all" }} />)
    expect(screen.getByText(/Sincroniza Gmail/)).toBeTruthy()
  })
})

describe("ContactList · cargar más", () => {
  it("no duplica contactos que ya estaban en la lista", async () => {
    vi.mocked(actions.listMailContacts).mockResolvedValueOnce({
      data: { items: [contact(), contact({ id: "c9", companyName: "Nueva" })], nextCursor: null },
      error: null,
    })
    render(<ContactList initialPage={{ items: [contact()], nextCursor: "cur" }} search={{ filter: "all" }} />)
    fireEvent.click(screen.getByRole("button", { name: "Cargar más" }))
    await waitFor(() => expect(screen.getByText("Nueva")).toBeTruthy())
    expect(screen.getAllByText("Acme")).toHaveLength(1)
  })
})
