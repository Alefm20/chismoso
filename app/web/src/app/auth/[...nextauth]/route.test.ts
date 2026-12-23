// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { decode, encode } from "@auth/core/jwt"
import { NextRequest } from "next/server"
import { ANA, TEST_SECRET } from "@/lib/session/session.test-data"

// Con Auth.js real: lo que se mira es la caducidad de las cookies que salen de aquí.
const NAME = "authjs.session-token"
const SITE = "http://localhost:3000"
const DAY = 24 * 60 * 60
const ENTERED = Date.parse("2026-12-01T10:00:00Z")

type Handler = (req: NextRequest) => Promise<Response>
let route: { GET: Handler; POST: Handler }
let cookie: string
const fetchMock = vi.fn(async (): Promise<Response> => Response.json({ ok: true }))

beforeEach(async () => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("AUTH_URL", SITE)
  vi.stubGlobal("fetch", fetchMock)
  vi.spyOn(console, "error").mockImplementation(() => {})
  vi.useFakeTimers({ toFake: ["Date"], now: ENTERED })
  vi.resetModules()
  route = (await import("./route")) as unknown as typeof route
  cookie = `${NAME}=${await encode({ token: { userId: ANA, v: 1, sv: 1 }, secret: TEST_SECRET, salt: NAME, maxAge: 7 * DAY })}`
  // Seis días después: cualquier cookie firmada ahora duraría más de siete desde que se entró.
  vi.setSystemTime(ENTERED + 6 * DAY * 1000)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  fetchMock.mockClear()
})

const ask = (method: "GET" | "POST", path: string, body: object = {}, cookies = cookie) =>
  route[method](
    new NextRequest(`${SITE}${path}`, {
      method,
      headers: { cookie: cookies, "content-type": "application/json" },
      ...(method === "POST" ? { body: JSON.stringify(body) } : {}),
    }),
  )

/** Días que duraría, desde que se entró, la cookie de sesión que emite la respuesta; null si no emite ninguna. */
async function lifetime(res: Response): Promise<number | null> {
  const emitted = res.headers.getSetCookie().find((c) => c.startsWith(NAME) && !/=;/.test(c))
  if (!emitted) return null
  const value = decodeURIComponent(emitted.slice(emitted.indexOf("=") + 1).split(";")[0])
  const { exp } = (await decode({ token: value, secret: TEST_SECRET, salt: NAME })) as { exp: number }
  return Math.round((exp - ENTERED / 1000) / DAY)
}

async function csrf() {
  const res = await ask("GET", "/auth/csrf")
  const { csrfToken } = (await res.json()) as { csrfToken: string }
  return { csrfToken, cookies: [cookie, ...res.headers.getSetCookie().map((c) => c.split(";")[0])].join("; ") }
}

describe("la sesión dura 7 días desde que se entra", () => {
  it.each([
    ["/auth/session", 404],
    ["/auth/session/", 404],
    ["/auth//session", 404],
    ["/auth/session?x=1", 404],
    ["/auth/session/credentials", 404],
    // Estas no las reconoce Auth.js.
    ["/auth/SESSION", 400],
    ["/auth/%73ession", 400],
    ["/auth/%2573ession", 400],
  ])("%s no existe: ni renueva la cookie ni la toca", async (path, status) => {
    const { csrfToken, cookies } = await csrf()
    for (const res of [await ask("GET", path), await ask("POST", path, { csrfToken, data: { sv: 9 } }, cookies)]) {
      expect(await lifetime(res)).toBeNull()
      expect(res.status).toBe(status)
      expect(res.headers.getSetCookie()).toEqual([])
    }
  })

  it.each(["csrf", "providers", "signin", "signin/credentials", "signout", "callback/credentials", "error", "verify-request", "webauthn-options", "webauthn-options/credentials"])(
    "/auth/%s no la alarga",
    async (action) => {
      fetchMock.mockImplementation(async () => Response.json({}, { status: 401 }))
      const { csrfToken, cookies } = await csrf()
      expect(await lifetime(await ask("GET", `/auth/${action}`))).toBeNull()
      expect(await lifetime(await ask("POST", `/auth/${action}`, { csrfToken, email: "ana@example.com", password: "no-es-esta" }, cookies))).toBeNull()
    },
  )

  it("entrar otra vez con la contraseña sí empieza otros siete días", async () => {
    fetchMock.mockImplementation(async () => Response.json({ user: { id: ANA, email: "ana@example.com", name: null, sessionVersion: 1 } }))
    const { csrfToken, cookies } = await csrf()
    expect(await lifetime(await ask("POST", "/auth/callback/credentials", { csrfToken, email: "ana@example.com", password: "12345678" }, cookies))).toBe(13)
  })

  it("la cookie que emite al entrar solo lleva lo que espera la API", async () => {
    fetchMock.mockImplementation(async () => Response.json({ user: { id: ANA, email: "ana@example.com", name: "Ana", sessionVersion: 4 } }))
    const { csrfToken, cookies } = await csrf()
    const res = await ask("POST", "/auth/callback/credentials", { csrfToken, email: "ana@example.com", password: "12345678" }, cookies)
    const value = decodeURIComponent(res.headers.getSetCookie().find((c) => c.startsWith(`${NAME}=`))!.slice(NAME.length + 1).split(";")[0])
    const claims = (await decode({ token: value, secret: TEST_SECRET, salt: NAME })) as Record<string, unknown>
    expect(claims).toEqual({ userId: ANA, v: 1, sv: 4, iat: expect.any(Number), exp: expect.any(Number), jti: expect.any(String) })
  })
})

describe("POST /auth/signout", () => {
  const cleared = (res: Response) => res.headers.getSetCookie().some((c) => c.startsWith(`${NAME}=;`))
  const revoked = () => (fetchMock.mock.calls as unknown[][]).filter(([url]) => String(url).endsWith("/auth/logout")).length

  beforeEach(() => void fetchMock.mockImplementation(async () => Response.json({ ok: true })))

  it.each([["sin él", {}], ["con uno inventado", { csrfToken: "inventado" }]])("%s no cierra la sesión, ni aquí ni en la API", async (_name, body) => {
    const { cookies } = await csrf()
    const res = await ask("POST", "/auth/signout", body, cookies)
    expect(revoked()).toBe(0)
    expect(cleared(res)).toBe(false)
  })

  it.each(["/auth/signout", "/auth/signout/", "/auth//signout"])("con el token CSRF bueno, %s la cierra en los dos sitios", async (path) => {
    const { csrfToken, cookies } = await csrf()
    const res = await ask("POST", path, { csrfToken }, cookies)
    expect(revoked()).toBe(1)
    expect(cleared(res)).toBe(true)
  })
})
