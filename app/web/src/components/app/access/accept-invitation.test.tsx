import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"

const accept = vi.hoisted(() => vi.fn())
vi.mock("@/lib/actions/auth", () => ({ acceptInvitationAction: accept }))
const { AcceptInvitation } = await import("./accept-invitation")

const invitation = { email: "nueva@example.com", tenantName: "Prueba", roleName: "Lectura", userExists: false }
afterEach(cleanup)

it("una invitación que no sirve lo explica y no enseña el formulario", () => {
  render(<AcceptInvitation token="t" preview={{ problem: "Ya se usó" }} />)
  expect(screen.getByRole("heading", { name: "Esta invitación no sirve" })).toBeTruthy()
  expect(screen.queryByLabelText("Tu nombre")).toBeNull()
})

// Al entrar, Next repinta la página con la cookie nueva y la invitación ya consta como usada.
it("al aceptar, el repintado con la invitación ya usada no enseña un error ni impide el salto", async () => {
  const replace = vi.fn()
  vi.stubGlobal("location", { replace })
  accept.mockResolvedValue({ error: null, redirectTo: "/" })
  const { rerender } = render(<AcceptInvitation token="t" preview={{ invitation }} />)
  fireEvent.click(screen.getByRole("button", { name: "Crear cuenta y entrar" }))
  rerender(<AcceptInvitation token="t" preview={{ problem: "Ya se usó" }} />)
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/"))
  expect(screen.queryByText("Ya se usó")).toBeNull()
  vi.unstubAllGlobals()
})
