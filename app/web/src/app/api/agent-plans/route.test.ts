// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"
import { GET as LIST } from "./route"
import { GET as ACTIVITY } from "./activity/route"
import { GET as EVENTS } from "./events/route"

const cookie = await sessionCookie()
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
})


afterEach(() => vi.unstubAllGlobals())

describe("proxy de la lista de planes", () => {
  it("reenvía la query a la API con la clave web", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      Response.json({ items: [], total: 0, limit: 10, offset: 0 }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const res = await LIST(new Request("http://localhost:3000/api/agent-plans?active=true&limit=10&offset=20", { headers: { cookie } }), undefined)
    expect(res.status).toBe(200)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/agent-plans\?active=true&limit=10&offset=20$/)
    expect(init?.headers).toHaveProperty("X-Client-Key")
  })

  it("acota limit y offset y descarta parámetros desconocidos", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({}))
    vi.stubGlobal("fetch", fetchMock)
    await LIST(new Request("http://localhost:3000/api/agent-plans?status=DONE&limit=5000&offset=-4&evil=1&sessionId=s1", { headers: { cookie } }), undefined)
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/agent-plans\?status=DONE&sessionId=s1&limit=100&offset=0$/)
    await LIST(new Request("http://localhost:3000/api/agent-plans?limit=0", { headers: { cookie } }), undefined)
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/agent-plans\?limit=1$/)
  })

  it("devuelve el error de la API y 502 si no responde", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "mal" }, { status: 400 })))
    expect((await LIST(new Request("http://localhost:3000/api/agent-plans?status=x", { headers: { cookie } }), undefined)).status).toBe(400)
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down") }))
    expect((await LIST(new Request("http://localhost:3000/api/agent-plans", { headers: { cookie } }), undefined)).status).toBe(502)
  })
})

describe("proxy de la actividad", () => {
  it("pide /agent-plans/activity", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ steps: [], plans: [] }))
    vi.stubGlobal("fetch", fetchMock)
    const res = await ACTIVITY(new Request("http://localhost:3000/api/agent-plans/activity", { headers: { cookie } }), undefined)
    expect(res.status).toBe(200)
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/agent-plans\/activity$/)
  })
  it("502 si la API no responde", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down") }))
    expect((await ACTIVITY(new Request("http://localhost:3000/api/agent-plans/activity", { headers: { cookie } }), undefined)).status).toBe(502)
  })
})

describe("proxy SSE global", () => {
  it("reenvía el stream y propaga el abort", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      new Response("event: plan.status\ndata: {}\n\n", { headers: { "content-type": "text/event-stream" } }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const ac = new AbortController()
    const res = await EVENTS(new Request("http://localhost:3000/api/agent-plans/events", { headers: { cookie }, signal: ac.signal }), undefined)
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/)
    expect(await res.text()).toContain("plan.status")
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/\/agent-plans\/events$/)
    ac.abort()
    expect(init.signal?.aborted).toBe(true)
  })
  it("conserva el 503 de exceso de conexiones", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "demasiadas" }, { status: 503 })))
    expect((await EVENTS(new Request("http://localhost:3000/api/agent-plans/events", { headers: { cookie } }), undefined)).status).toBe(503)
  })
})
