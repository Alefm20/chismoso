// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MAX_FILE_BYTES } from "@/lib/fx/import-rates"
import { sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"
import { POST } from "./route"

const cookie = await sessionCookie()
const good = { seriesKey: "ELTOQUE", format: "csv", content: "fecha,desde,hasta,tasa\n", dryRun: true }
const post = (body: string | ReadableStream, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://localhost:3000/api/rates/import", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", cookie, ...headers },
      body,
      duplex: "half",
    } as RequestInit),
    undefined,
  )

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("WEB_CLIENT_KEY", "k")
  vi.stubGlobal("fetch", fetchMock)
  fetchMock.mockImplementation(async () => Response.json({ dryRun: true, rows: [], created: 0, skipped: 0, errors: 0 }, { status: 201 }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  fetchMock.mockReset()
})

describe("subida de tasas", () => {
  it("reenvía a la API, con la sesión de la persona, solo los campos conocidos", async () => {
    const res = await post(JSON.stringify({ ...good, otro: 1 }))
    expect(res.status).toBe(201)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/fx\/rates\/import$/)
    expect(init.headers).toMatchObject({ "X-Client-Key": "k", Cookie: cookie })
    expect(JSON.parse(init.body as string)).toEqual(good)
  })

  it("otra web o un cuerpo que no es JSON no pasan", async () => {
    expect((await post(JSON.stringify(good), { origin: "https://evil.test" })).status).toBe(403)
    expect((await post(JSON.stringify(good), { "content-type": "text/plain" })).status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("sin decir si es una prueba o va en serio, no se importa nada", async () => {
    for (const body of ["{", "null", "[]", JSON.stringify({ ...good, dryRun: undefined }), JSON.stringify({ ...good, dryRun: "false" }), JSON.stringify({ ...good, format: "xls" }), JSON.stringify({ ...good, content: 5 })])
      expect((await post(body)).status, body).toBe(400)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("cabe un Excel de 1,5 MB en base64", async () => {
    const content = Buffer.alloc(MAX_FILE_BYTES).toString("base64")
    expect(content.length).toBe(2_000_000)
    expect((await post(JSON.stringify({ ...good, format: "xlsx", content }))).status).toBe(201)
  })

  it("lo que pasa del tope se corta sin leerlo entero, aunque no declare su tamaño", async () => {
    let sent = 0
    const endless = new ReadableStream({
      pull(c) {
        sent += 100_000
        c.enqueue(new Uint8Array(100_000).fill(32))
      },
    })
    const res = await post(endless)
    expect(res.status).toBe(413)
    expect((await res.json()).message).toContain("1,5 MB")
    expect(sent).toBeLessThan(4_000_000)
    expect((await post("{}", { "content-length": "99999999" })).status).toBe(413)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("los fallos de la API llegan tal cual, y si no responde se dice", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: { code: "FX_PRINCIPAL_ONLY" } }, { status: 403 }))
    const res = await post(JSON.stringify(good))
    expect([res.status, await res.json()]).toEqual([403, { error: { code: "FX_PRINCIPAL_ONLY" } }])
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"))
    expect((await post(JSON.stringify(good))).status).toBe(502)
  })
})
