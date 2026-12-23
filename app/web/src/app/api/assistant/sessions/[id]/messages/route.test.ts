import { afterEach, describe, expect, it, vi } from "vitest"
import { POST } from "./route"

const ctx = { params: Promise.resolve({ id: "s1" }) }
const req = (headers: Record<string, string>) =>
  new Request("http://localhost:3000/api/assistant/sessions/s1/messages", {
    method: "POST",
    headers: { host: "localhost:3000", ...headers },
    body: JSON.stringify({ content: "hola" }),
  })

describe("proxy SSE del asistente", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("rechaza con 403 un Origin distinto (CSRF) sin llamar a la API", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    const res = await POST(
      req({ origin: "https://evil.test", "content-type": "application/json" }),
      ctx,
    )
    expect(res.status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("rechaza con 403 sin Origin o sin Content-Type application/json", async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal("fetch", fetchMock)
    expect((await POST(req({ "content-type": "application/json" }), ctx)).status).toBe(403)
    expect(
      (await POST(req({ origin: "http://localhost:3000", "content-type": "text/plain" }), ctx))
        .status,
    ).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("mismo origen y JSON: reenvía a la API", async () => {
    const fetchMock = vi.fn(
      async () => new Response("event: done\ndata: {}\n\n", { headers: { "content-type": "text/event-stream" } }),
    )
    vi.stubGlobal("fetch", fetchMock)
    const res = await POST(
      req({ origin: "http://localhost:3000", "content-type": "application/json; charset=utf-8" }),
      ctx,
    )
    expect(res.status).toBe(200)
    expect(fetchMock).toHaveBeenCalledOnce()
  })
})
