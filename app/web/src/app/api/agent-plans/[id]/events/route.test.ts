// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"
import { GET } from "./route"

const cookie = await sessionCookie()
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
})

const ctx = { params: Promise.resolve({ id: "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22" }) }

describe("proxy SSE de eventos del plan", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("reenvía el stream como text/event-stream y propaga el abort del navegador", async () => {
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () =>
        new Response("event: plan.status\ndata: {}\n\n", { headers: { "content-type": "text/event-stream" } }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const ac = new AbortController()
    const res = await GET(new Request("http://localhost:3000/api/agent-plans/3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22/events", { headers: { cookie }, signal: ac.signal }), ctx)
    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toMatch(/text\/event-stream/)
    expect(res.headers.get("cache-control")).toMatch(/no-cache/)
    expect(await res.text()).toContain("event: plan.status")
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toMatch(/\/agent-plans\/3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22\/events$/)
    expect(init.signal?.aborted).toBe(false)
    ac.abort()
    expect(init.signal?.aborted).toBe(true)
  })

  it("si la API responde error, lo devuelve sin convertirlo en stream", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "no existe" }, { status: 404 })))
    const res = await GET(new Request("http://localhost:3000/api/agent-plans/3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22/events", { headers: { cookie } }), ctx)
    expect(res.status).toBe(404)
  })

  it("502 si la API no responde", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("down") }))
    expect((await GET(new Request("http://localhost:3000/api/agent-plans/3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22/events", { headers: { cookie } }), ctx)).status).toBe(502)
  })

  it("400 si el id no es un UUID", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    for (const id of ["..", "%2E%2E", "no-es-uuid"]) {
      expect((await GET(new Request("http://localhost:3000/x", { headers: { cookie } }), { params: Promise.resolve({ id }) })).status).toBe(400)
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
