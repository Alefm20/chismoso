// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import proxy, { config } from "./proxy"
import { sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"

const ask = (path: string, init: { cookie?: string; method?: string; headers?: Record<string, string> } = {}) =>
  proxy(new NextRequest(`http://localhost:3000${path}`, { method: init.method, headers: { ...init.headers, ...(init.cookie ? { cookie: init.cookie } : {}) } }))
const passes = (res: Response) => res.headers.get("x-middleware-next") === "1"

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("AUTH_URL", "http://localhost:3000")
})
afterEach(() => vi.unstubAllEnvs())

describe("proxy: sin sesión no se entra", () => {
  it.each(["/", "/products", "/settings/users", "/assistant", "/design-system", "/products/icon.png", "/loginx"])("%s manda a /login", async (path) => {
    const res = await ask(path)
    expect(res.status).toBe(307)
    const to = new URL(res.headers.get("location")!)
    expect(to.pathname).toBe("/login")
    expect(to.searchParams.get("callbackUrl")).toBe(path === "/" ? null : path)
  })

  it("los datos de /api responden 401 en vez de redirigir", async () => {
    const res = await ask("/api/knowledge/export")
    expect(res.status).toBe(401)
  })

  it.each(["/login", "/recuperar", "/recuperar/confirmar?token=x", "/invitacion?token=x", "/auth/session", "/icon.png", "/apple-icon.png"])(
    "%s se abre sin sesión",
    async (path) => expect(passes(await ask(path))).toBe(true),
  )

  it("con sesión pasa y la respuesta no emite ni renueva cookies", async () => {
    const res = await ask("/products", { cookie: await sessionCookie() })
    expect(passes(res)).toBe(true)
    expect(res.headers.get("set-cookie")).toBeNull()
  })

  it("una cookie inventada no vale", async () => {
    expect((await ask("/products", { cookie: "authjs.session-token=x" })).status).toBe(307)
  })

  it("una acción de servidor llega a la acción, que comprueba la sesión y redirige ella", async () => {
    expect(passes(await ask("/products", { method: "POST", headers: { "next-action": "abc" } }))).toBe(true)
    expect((await ask("/products", { headers: { "next-action": "abc" } })).status).toBe(307)
  })

  it("cubre todo menos los archivos internos de Next", () => {
    const re = new RegExp(`^${config.matcher[0]}$`)
    for (const p of ["/", "/products", "/api/agent-plans", "/icon.png", "/a.b/c"]) expect(re.test(p), p).toBe(true)
    expect(re.test("/_next/static/x.js")).toBe(false)
  })
})
