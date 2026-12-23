import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

// Los formularios con las acciones de verdad; solo se finge lo que hay detrás.
const back = vi.hoisted(() => ({ signIn: vi.fn(), post: vi.fn() }))
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined }) }))
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }))
vi.mock("@/lib/session/auth", () => ({ signOut: vi.fn() }))
vi.mock("@/lib/session/revoke", () => ({ revokeSession: vi.fn() }))
vi.mock("@/lib/session/sign-in", () => ({ trySignIn: back.signIn }))
vi.mock("@/lib/api/client", () => ({ publicApi: () => ({ POST: back.post }) }))
const { LoginForm } = await import("./login-form")
const { AcceptInvitation } = await import("./accept-invitation")
const { RequestResetForm } = await import("./request-reset-form")

const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement
const write = (label: string, value: string) => fireEvent.change(field(label), { target: { value } })
const send = (name: string) => act(async () => fireEvent.click(screen.getByRole("button", { name })))

beforeEach(() => {
  back.signIn.mockResolvedValue("rechazado")
  back.post.mockResolvedValue({ error: { error: { code: "INTERNAL_ERROR" } } })
})
afterEach(cleanup)

it("entrar con la contraseña mal conserva el correo, no la contraseña, y se puede repetir", async () => {
  render(<LoginForm />)
  for (const email of ["ana@example.com", "otra@example.com"]) {
    write("Correo", email)
    write("Contraseña", "no-es-esta-1")
    await send("Entrar")
    expect(screen.getByRole("alert").textContent).toContain("no son correctos")
    expect(field("Correo").value).toBe(email)
    expect(field("Contraseña").value).toBe("")
  }
})

it("un correo mal escrito se conserva tal cual para corregirlo", async () => {
  render(<LoginForm />)
  write("Correo", "Ana@ejemplo")
  await send("Entrar")
  expect(field("Correo").value).toBe("Ana@ejemplo")
})

it("aceptar la invitación con dos contraseñas distintas, o si falla, conserva el nombre", async () => {
  render(<AcceptInvitation token="t" preview={{ invitation: { email: "nueva@example.com", tenantName: "Prueba", roleName: "Lectura", userExists: false } }} />)
  write("Tu nombre", "Ana Prueba")
  write("Contraseña", "clave-larga-1")
  write("Repite la contraseña", "clave-larga-2")
  await send("Crear cuenta y entrar")
  expect(screen.getByText("No coincide")).toBeTruthy()
  expect([field("Tu nombre").value, field("Correo").value, field("Contraseña").value]).toEqual(["Ana Prueba", "nueva@example.com", ""])
  write("Contraseña", "clave-larga-1")
  write("Repite la contraseña", "clave-larga-1")
  await send("Crear cuenta y entrar")
  expect(screen.getByRole("alert").textContent).toContain("mismo enlace")
  expect(field("Tu nombre").value).toBe("Ana Prueba")
})

it("si falla pedir el enlace, el correo sigue escrito", async () => {
  render(<RequestResetForm />)
  write("Correo", "ana@example.com")
  await send("Pedir un enlace")
  expect(screen.getByRole("alert")).toBeTruthy()
  expect(field("Correo").value).toBe("ana@example.com")
})
