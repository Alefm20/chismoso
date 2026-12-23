// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cookiesOf, sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"

const s = vi.hoisted(() => ({ cookie: "", headers: {} as Record<string, string>, signIn: vi.fn(), signOut: vi.fn() }))
vi.mock("next/headers", () => ({ headers: async () => new Headers({ ...s.headers, ...(s.cookie ? { cookie: s.cookie } : {}) }), cookies: async () => cookiesOf(new Headers(s.cookie ? { cookie: s.cookie } : {})) }))
vi.mock("@/lib/session/auth", () => ({ signIn: s.signIn, signOut: s.signOut }))
const { changePasswordAction } = await import("./account")

const INPUT = { currentPassword: "clave-vieja-1", newPassword: "clave-nueva-1" }
let sent: { path: string; body: unknown }[] = []

function api(password: Response) {
  sent = []
  vi.stubGlobal("fetch", vi.fn(async (req: Request) => {
    const path = new URL(req.url).pathname
    sent.push({ path, body: req.method === "POST" ? await req.json() : null })
    return path === "/me" ? Response.json({ user: { id: "x", email: "ana@example.com", name: "Ana" } }) : password
  }))
}

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("AUTH_URL", "http://localhost:3000")
  s.cookie = await sessionCookie()
  s.headers = {}
  s.signIn.mockReset()
  s.signOut.mockReset()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("cambiar la propia contraseña", () => {
  it("entra otra vez desde el servidor con la nueva y con el correo que dice la API", async () => {
    api(Response.json({ ok: true, sessionVersion: 7 }))
    expect(await changePasswordAction(INPUT)).toEqual({ data: { redirectTo: null }, error: null })
    expect(s.signIn).toHaveBeenCalledWith("credentials", { email: "ana@example.com", password: "clave-nueva-1", redirect: false })
  })

  it("si no puede entrar otra vez, borra la cookie y lleva a /login", async () => {
    api(Response.json({ ok: true, sessionVersion: 7 }))
    s.signIn.mockRejectedValue(new Error("caída"))
    expect(await changePasswordAction(INPUT)).toEqual({ data: { redirectTo: "/login?reset=1" }, error: null })
    expect(s.signOut).toHaveBeenCalledWith({ redirect: false })
  })

  it("si la actual no es correcta lo dice en su campo y no toca la sesión", async () => {
    api(Response.json({ message: "x", error: { code: "CURRENT_PASSWORD_INVALID", message: "x" } }, { status: 422 }))
    expect(await changePasswordAction(INPUT)).toMatchObject({ error: expect.stringMatching(/actual no es correcta/), fieldErrors: { currentPassword: expect.any(String) } })
    expect(s.signIn).not.toHaveBeenCalled()
    expect(s.signOut).not.toHaveBeenCalled()
  })

  it("la IP que escriba el navegador no llega a la API; la del proxy de confianza, sí", async () => {
    s.headers = { "x-forwarded-for": "6.6.6.6, 9.9.9.9" }
    api(Response.json({ ok: true, sessionVersion: 7 }))
    await changePasswordAction(INPUT)
    expect(sent.at(-1)).toEqual({ path: "/me/password", body: INPUT })
    vi.stubEnv("TRUSTED_PROXY", "1")
    api(Response.json({ ok: true, sessionVersion: 7 }))
    await changePasswordAction(INPUT)
    expect(sent.at(-1)?.body).toEqual({ ...INPUT, ip: "9.9.9.9" })
  })

  it("sin sesión no se llama a la API", async () => {
    s.cookie = ""
    api(Response.json({}))
    await expect(changePasswordAction(INPUT)).rejects.toMatchObject({ digest: expect.stringMatching(/NEXT_REDIRECT.*\/login/) })
    expect(sent).toEqual([])
  })
})
