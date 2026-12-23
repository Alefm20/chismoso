// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"
import { POST as approve } from "./route"
import { POST as reject } from "../reject/route"
import { POST as cancel } from "../cancel/route"
import { GET as getPlan } from "../route"

const cookie = await sessionCookie()
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
})

const ctx = { params: Promise.resolve({ id: "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22" }) }
const post = (headers: Record<string, string>, body = JSON.stringify({ hash: "h1" })) =>
  new Request("http://localhost:3000/api/agent-plans/3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22/approve", {
    method: "POST",
    headers: { host: "localhost:3000", cookie, ...headers },
    body,
  })
const ok = { origin: "http://localhost:3000", "content-type": "application/json" }

describe("proxy de aprobación de planes", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("rechaza con 403 un Origin distinto o un Content-Type que no es JSON, sin llamar a la API", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    for (const handler of [approve, reject, cancel]) {
      expect((await handler(post({ origin: "https://evil.test", "content-type": "application/json" }), ctx)).status).toBe(403)
      expect((await handler(post({ "content-type": "application/json" }), ctx)).status).toBe(403)
      expect((await handler(post({ origin: "http://localhost:3000", "content-type": "text/plain" }), ctx)).status).toBe(403)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("approve reenvía el hash a la API con la clave del cliente y devuelve su respuesta", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ id: "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22", status: "APPROVED" }))
    vi.stubGlobal("fetch", fetchMock)
    vi.stubEnv("WEB_CLIENT_KEY", "k")
    const res = await approve(post(ok), ctx)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ id: "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22", status: "APPROVED" })
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/\/agent-plans\/3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22\/approve$/)
    expect(init.method).toBe("POST")
    expect(init.body).toBe(JSON.stringify({ hash: "h1" }))
    expect((init.headers as Record<string, string>)["X-Client-Key"]).toBe("k")
  })

  it("reject y cancel llaman a su endpoint", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ ok: true }))
    vi.stubGlobal("fetch", fetchMock)
    await reject(post(ok, "{}"), ctx)
    await cancel(post(ok, "{}"), ctx)
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      expect.stringMatching(/\/agent-plans\/3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22\/reject$/),
      expect.stringMatching(/\/agent-plans\/3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22\/cancel$/),
    ])
  })

  it("conserva los 409 y 410 de la API tal cual", async () => {
    for (const status of [409, 410]) {
      vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "no" }, { status })))
      const res = await approve(post(ok), ctx)
      expect(res.status).toBe(status)
      expect(await res.json()).toEqual({ message: "no" })
    }
  })

  it("502 si la API no responde", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down") }))
    expect((await approve(post(ok), ctx)).status).toBe(502)
  })

  it("GET del plan lo pide a la API sin caché", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ id: "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22" }))
    vi.stubGlobal("fetch", fetchMock)
    const res = await getPlan(new Request("http://localhost:3000/api/agent-plans/3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22", { headers: { cookie } }), ctx)
    expect(res.status).toBe(200)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/\/agent-plans\/3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22$/)
    expect(init.cache).toBe("no-store")
  })

  it("400 si el id no es un UUID (sin llamar a la API) en todas las rutas; uno válido pasa", async () => {
    const fetchMock = vi.fn(async () => Response.json({ ok: true }))
    vi.stubGlobal("fetch", fetchMock)
    for (const id of ["..", "%2E%2E", "no-es-uuid", "p1"]) {
      const c = { params: Promise.resolve({ id }) }
      for (const h of [approve, reject, cancel]) expect((await h(post(ok), c)).status).toBe(400)
      expect((await getPlan(new Request("http://localhost:3000/x", { headers: { cookie } }), c)).status).toBe(400)
    }
    expect(fetchMock).not.toHaveBeenCalled()
    expect((await approve(post(ok), ctx)).status).toBe(200)
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it("413 si el cuerpo supera 16 KB", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const big = JSON.stringify({ hash: "x".repeat(17 * 1024) })
    expect((await approve(post(ok, big), ctx)).status).toBe(413)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
