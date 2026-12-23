import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { GmailBanner } from "./gmail-banner"

vi.mock("@/server-actions/mail", () => ({ connectGmail: vi.fn(async () => ({ error: null })) }))

afterEach(cleanup)

const base = { email: null, status: null, expired: false, configured: true } as const

describe("GmailBanner", () => {
  it("no se muestra si Gmail está conectado", () => {
    const { container } = render(
      <GmailBanner status={{ ...base, connected: true, email: "yo@x.com", status: "CONNECTED" }} />,
    )
    expect(container.innerHTML).toBe("")
  })

  it("sin conectar ofrece 'Conectar Gmail' en un formulario (server action)", () => {
    render(<GmailBanner status={{ ...base, connected: false }} />)
    expect(screen.getByText("Gmail no está conectado")).toBeTruthy()
    const button = screen.getByRole("button", { name: "Conectar Gmail" }) as HTMLButtonElement
    expect(button.type).toBe("submit")
    expect(button.closest("form")).not.toBeNull()
    expect(button.disabled).toBe(false)
  })

  it("caducado ofrece reconectar", () => {
    render(
      <GmailBanner
        status={{ ...base, connected: false, expired: true, email: "yo@x.com", status: "EXPIRED" }}
      />,
    )
    expect(screen.getByText(/yo@x.com\) ha caducado/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Reconectar Gmail" })).toBeTruthy()
  })

  it("sin credenciales OAuth en la API el botón queda deshabilitado", () => {
    render(<GmailBanner status={{ ...base, connected: false, configured: false }} />)
    expect((screen.getByRole("button", { name: "Conectar Gmail" }) as HTMLButtonElement).disabled).toBe(true)
  })
})
