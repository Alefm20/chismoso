// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CredentialsSignin } from "@auth/core/errors"
import { cookiesOf, sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"

const calls = vi.hoisted(() => ({ order: [] as string[], cookie: "", signIn: vi.fn(), signOut: vi.fn() }))
vi.mock("next/headers", () => ({ headers: async () => new Headers(calls.cookie ? { cookie: calls.cookie } : {}), cookies: async () => cookiesOf(new Headers(calls.cookie ? { cookie: calls.cookie } : {})) }))
vi.mock("@/lib/session/auth", () => ({ signIn: calls.signIn, signOut: calls.signOut }))
const { acceptInvitationAction, confirmResetAction, loginAction, logoutAction, requestResetAction } = await import("./auth")

const form = (v: Record<string, string>) => {
  const f = new FormData()
  for (const [k, x] of Object.entries(v)) f.set(k, x)
  return f
}
const EMPTY = { error: null }
const reply = (status: number, code?: string) => vi.fn(async () => Response.json(code ? { message: "x", error: { code, message: "x" } } : { ok: true }, { status }))

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("AUTH_URL", "http://localhost:3000")
  calls.order = []
  calls.cookie = ""
  calls.signIn.mockReset()
  calls.signOut.mockReset().mockImplementation(async () => void calls.order.push("borrar cookie"))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("entrar", () => {
  const good = { email: "ana@example.com", password: "12345678" }

  it("el destino solo puede ser interno", async () => {
    expect(await loginAction(EMPTY, form({ ...good, callbackUrl: "/agent?tab=planes" }))).toEqual({ error: null, redirectTo: "/agent?tab=planes" })
    expect(await loginAction(EMPTY, form({ ...good, callbackUrl: "https://evil.test" }))).toEqual({ error: null, redirectTo: "/" })
  })

  it("contraseña mala y correo que no existe dan el mismo mensaje; un fallo nuestro, otro", async () => {
    calls.signIn.mockRejectedValue(new CredentialsSignin())
    expect(await loginAction(EMPTY, form(good))).toEqual({ error: "El correo o la contraseña no son correctos.", values: { email: good.email } })
    calls.signIn.mockRejectedValue(new Error("API caída"))
    expect((await loginAction(EMPTY, form(good))).error).toMatch(/No hemos podido/)
  })

  it("demasiados intentos se dice", async () => {
    calls.signIn.mockRejectedValue(Object.assign(new CredentialsSignin(), { code: "rate_limited" }))
    expect((await loginAction(EMPTY, form(good))).error).toMatch(/Demasiados intentos/)
  })
})

describe("salir", () => {
  it("cierra la sesión en la API antes de borrar la cookie", async () => {
    calls.cookie = await sessionCookie()
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.order.push(`${init.method} ${new URL(url).pathname}`)
      expect(new Headers(init.headers).get("cookie")).toBe(calls.cookie)
      return Response.json({ ok: true })
    }))
    expect(await logoutAction()).toBe("/login?salida=1")
    expect(calls.order).toEqual(["POST /auth/logout", "borrar cookie"])
  })

  it("si la API no responde, borra la cookie igual y avisa", async () => {
    calls.cookie = await sessionCookie()
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("caída") }))
    expect(await logoutAction()).toBe("/login?salida=parcial")
    expect(calls.order).toEqual(["borrar cookie"])
  })
})

describe("recuperar e invitación", () => {
  const pass = { token: "t".repeat(20), password: "clave-nueva-1", confirm: "clave-nueva-1" }

  it("pedir el enlace responde lo mismo exista o no el correo", async () => {
    vi.stubGlobal("fetch", reply(202))
    const r = await requestResetAction(EMPTY, form({ email: "nadie@example.com" }))
    expect(r.error).toBeNull()
    expect(r.success).toMatch(/Si ese correo tiene cuenta/)
  })

  it("un enlace gastado pide otro; un fallo pasajero deja repetir con el mismo", async () => {
    vi.stubGlobal("fetch", reply(422, "RESET_TOKEN_INVALID"))
    expect(await confirmResetAction(EMPTY, form(pass))).toMatchObject({ error: expect.stringMatching(/Pide otro/), spent: true })
    for (const fetchMock of [reply(500, "INTERNAL_ERROR"), vi.fn(async () => { throw new Error("caída") })]) {
      vi.stubGlobal("fetch", fetchMock)
      const r = await confirmResetAction(EMPTY, form(pass))
      expect(r.error).toMatch(/mismo enlace/)
      expect(r.spent).toBeFalsy()
      const inv = await acceptInvitationAction(EMPTY, form({ ...pass, name: "Ana", email: "ana@example.com", needsAccount: "1" }))
      expect(inv.error).toMatch(/mismo enlace/)
    }
  })

  it("con cuenta nueva entra directamente; si solo falla la entrada, manda a /login", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ tenantId: "t", userCreated: true })))
    const data = form({ ...pass, name: "Ana", email: "ana@example.com", needsAccount: "1" })
    expect(await acceptInvitationAction(EMPTY, data)).toEqual({ error: null, redirectTo: "/" })
    calls.signIn.mockRejectedValue(new Error("caída"))
    expect(await acceptInvitationAction(EMPTY, data)).toEqual({ error: null, redirectTo: "/login?invitacion=1" })
  })
})

it("ningún fallo devuelve al navegador una contraseña ni un token", async () => {
  const typed = { email: "ana@example.com", name: "Ana", token: "t".repeat(20), password: "secreta-larga-1", confirm: "secreta-larga-1", needsAccount: "1" }
  calls.signIn.mockRejectedValue(new CredentialsSignin())
  vi.stubGlobal("fetch", reply(500, "INTERNAL_ERROR"))
  for (const action of [loginAction, requestResetAction, confirmResetAction, acceptInvitationAction]) {
    for (const fields of [typed, { ...typed, email: "mal", name: "", confirm: "secreta-larga-2" }]) {
      const text = JSON.stringify(await action(EMPTY, form(fields)))
      expect(text, action.name).not.toContain("secreta")
      expect(text, action.name).not.toContain(typed.token)
    }
  }
})
