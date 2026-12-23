import { afterEach, describe, expect, it, vi } from "vitest"
import { GET as LIST } from "./route"
import { GET as ACTIVITY } from "./activity/route"
import { GET as EVENTS } from "./events/route"

// connection() exige un request scope de Next que los tests no tienen.
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: vi.fn(async () => {}) }))

afterEach(() => vi.unstubAllGlobals())

describe("proxy de la lista de planes", () => {
  it("reenvía la query a la API con la clave web", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      Response.json({ items: [], total: 0, limit: 10, offset: 0 }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const res = await LIST(new Request("http://localhost:3000/api/agent-plans?active=true&limit=10&offset=20"))
    expect(res.status).toBe(200)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/agent-plans\?active=true&limit=10&offset=20$/)
    expect(init?.headers).toHaveProperty("X-Client-Key")
  })

  it("acota limit y offset y descarta parámetros desconocidos", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({}))
    vi.stubGlobal("fetch", fetchMock)
    await LIST(new Request("http://localhost:3000/api/agent-plans?status=DONE&limit=5000&offset=-4&evil=1&sessionId=s1"))
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/agent-plans\?status=DONE&sessionId=s1&limit=100&offset=0$/)
    await LIST(new Request("http://localhost:3000/api/agent-plans?limit=0"))
    expect(fetchMock.mock.calls[1][0]).toMatch(/\/agent-plans\?limit=1$/)
  })

  it("devuelve el error de la API y 502 si no responde", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "mal" }, { status: 400 })))
    expect((await LIST(new Request("http://localhost:3000/api/agent-plans?status=x"))).status).toBe(400)
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down") }))
    expect((await LIST(new Request("http://localhost:3000/api/agent-plans"))).status).toBe(502)
  })
})

describe("proxy de la actividad", () => {
  it("pide /agent-plans/activity", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json({ steps: [], plans: [] }))
    vi.stubGlobal("fetch", fetchMock)
    const res = await ACTIVITY()
    expect(res.status).toBe(200)
    expect(fetchMock.mock.calls[0][0]).toMatch(/\/agent-plans\/activity$/)
  })
  it("502 si la API no responde", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down") }))
    expect((await ACTIVITY()).status).toBe(502)
  })
})

describe("proxy SSE global", () => {
  it("reenvía el stream y propaga el abort", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
      new Response("event: plan.status\ndata: {}\n\n", { headers: { "content-type": "text/event-stream" } }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const ac = new AbortController()
    const res = await EVENTS(new Request("http://localhost:3000/api/agent-plans/events", { signal: ac.signal }))
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/)
    expect(await res.text()).toContain("plan.status")
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/\/agent-plans\/events$/)
    ac.abort()
    expect(init.signal?.aborted).toBe(true)
  })
  it("conserva el 503 de exceso de conexiones", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "demasiadas" }, { status: 503 })))
    expect((await EVENTS(new Request("http://localhost:3000/api/agent-plans/events"))).status).toBe(503)
  })
})
