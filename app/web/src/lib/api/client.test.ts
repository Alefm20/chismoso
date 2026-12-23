// @vitest-environment node
import { AsyncLocalStorage } from "node:async_hooks"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PATH_HEADER } from "@/lib/session/safe-path"
import { ANA, cookiesOf, LUIS, sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"

// Cada petición del servidor tiene sus propias cabeceras, como en Next.
const request = vi.hoisted(() => ({ store: null as unknown as AsyncLocalStorage<Headers> }))
request.store = new AsyncLocalStorage<Headers>()
const renewed = vi.hoisted(() => ({ cookie: null as string | null }))
vi.mock("next/headers", () => ({
  headers: async () => request.store.getStore() ?? new Headers(),
  cookies: async () => cookiesOf(renewed.cookie ? new Headers({ cookie: renewed.cookie }) : (request.store.getStore() ?? new Headers())),
}))

const { apiFetch, getApi, publicApi, unwrap } = await import("./client")

const as = <T,>(cookie: string | null, fn: () => Promise<T>) => request.store.run(new Headers(cookie ? { cookie } : {}), fn)
const sent = (call: unknown[]) => {
  const [input, init] = call as [Request | string, RequestInit | undefined]
  return new Headers(input instanceof Request ? input.headers : init?.headers)
}
const at = <T,>(path: string, cookie: string | null, fn: () => Promise<T>) => request.store.run(new Headers({ [PATH_HEADER]: path, ...(cookie ? { cookie } : {}) }), fn)
const redirectOf = (p: Promise<unknown>) => p.then(() => null, (e: { digest?: string }) => e.digest ?? String(e))

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("AUTH_URL", "http://localhost:3000")
  vi.stubEnv("WEB_CLIENT_KEY", "clave-web")
})
afterEach(() => {
  renewed.cookie = null
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("cliente de la API por petición", () => {
  it("dos personas a la vez: cada llamada lleva la cookie de la suya y recibe lo suyo", async () => {
    const [ana, luis] = [await sessionCookie(ANA), await sessionCookie(LUIS)]
    const fetchMock = vi.fn(async (input: Request | string, init?: RequestInit) => {
      const cookie = sent([input, init]).get("cookie")
      // La primera respuesta tarda más: si algo se compartiera, se cruzarían.
      await new Promise((r) => setTimeout(r, cookie === ana ? 15 : 1))
      return Response.json({ de: cookie })
    })
    vi.stubGlobal("fetch", fetchMock)
    const read = async () => {
      const api = await getApi()
      const me = unwrap(await api.GET("/me")) as unknown as { de: string }
      const raw = await apiFetch<{ de: string }>("/tasks")
      return [me.de, raw.de]
    }
    const results = await Promise.all([as(ana, read), as(luis, read), as(ana, read), as(luis, read)])
    expect(results).toEqual([[ana, ana], [luis, luis], [ana, ana], [luis, luis]])
  })

  it("si una acción acaba de renovar la sesión, usa la nueva y no la de las cabeceras", async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({}))
    vi.stubGlobal("fetch", fetchMock)
    const [old, fresh] = [await sessionCookie(LUIS), await sessionCookie(ANA)]
    renewed.cookie = fresh
    await as(old, async () => {
      await (await getApi()).GET("/me")
      await apiFetch("/tasks")
    })
    expect(fetchMock.mock.calls.map((c) => sent(c).get("cookie"))).toEqual([fresh, fresh])
  })

  it("nunca guarda en caché y no reenvía las demás cookies", async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({}))
    vi.stubGlobal("fetch", fetchMock)
    const cookie = await sessionCookie()
    await as(`tema=oscuro; ${cookie}`, async () => {
      await (await getApi()).GET("/me")
      await apiFetch("/tasks")
    })
    for (const call of fetchMock.mock.calls) {
      expect(sent(call).get("cookie")).toBe(cookie)
      expect(sent(call).get("x-client-key")).toBe("clave-web")
      const [input, init] = call as [Request | string, RequestInit | undefined]
      expect(init?.cache ?? (input as Request).cache).toBe("no-store")
    }
  })

  it("sin sesión redirige a /login sin llamar a la API", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    expect(await as(null, () => redirectOf(getApi()))).toMatch(/NEXT_REDIRECT.*\/login/)
    expect(await as(null, () => redirectOf(apiFetch("/tasks")))).toMatch(/NEXT_REDIRECT.*\/login/)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("401 de la API lleva a /login; 403 es un error normal, sin redirigir", async () => {
    const cookie = await sessionCookie()
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "UNAUTHENTICATED", message: "x" } }, { status: 401 })))
    expect(await as(cookie, () => redirectOf(getApi().then((a) => a.GET("/me"))))).toMatch(/NEXT_REDIRECT.*\/login\?caducada=1/)
    expect(await as(cookie, () => redirectOf(apiFetch("/tasks")))).toMatch(/NEXT_REDIRECT.*\/login\?caducada=1/)
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "no", error: { code: "FORBIDDEN", message: "no" } }, { status: 403 })))
    await expect(as(cookie, () => apiFetch("/tasks"))).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" })
    await expect(as(cookie, async () => unwrap(await (await getApi()).GET("/me")))).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" })
  })

  it("al cerrarse la sesión, /login recuerda la pantalla, solo si es de aquí y nunca con un token", async () => {
    const cookie = await sessionCookie()
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({}, { status: 401 })))
    const target = async (path: string, who: string | null, fn: () => Promise<unknown>) => (await at(path, who, () => redirectOf(fn())))?.split(";")[2]
    const calls = [() => getApi().then((a) => a.GET("/me")), () => apiFetch("/tasks")]
    for (const call of calls) {
      for (const who of [cookie, null]) {
        expect(await target("/agent?tab=planes&run=1", who, call)).toBe("/login?caducada=1&callbackUrl=%2Fagent%3Ftab%3Dplanes%26run%3D1")
        for (const path of ["/", "//evil.test", "/\\evil.test", "https://evil.test/", "/invitacion?token=secreto", "/recuperar/confirmar?token=secreto", "/login?callbackUrl=/x"])
          expect(await target(path, who, call), path).toBe("/login?caducada=1")
      }
    }
  })

  it("las rutas públicas no llevan la sesión y su 401 no redirige", async () => {
    const fetchMock = vi.fn(async (..._args: unknown[]) => Response.json({ error: { code: "UNAUTHENTICATED", message: "x" } }, { status: 401 }))
    vi.stubGlobal("fetch", fetchMock)
    const res = await as(await sessionCookie(), () => publicApi().POST("/auth/password-reset", { body: { email: "a@example.com" } }))
    expect(res.response.status).toBe(401)
    expect(sent(fetchMock.mock.calls[0]).get("cookie")).toBeNull()
  })
})
