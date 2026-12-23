// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { MAX_IMPORT_BYTES } from "@/components/app/products/import-products"
import { sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"
import { POST } from "./route"

const cookie = await sessionCookie()
const form = (size = 10) => {
  const body = new FormData()
  body.append("file", new File([new Uint8Array(size)], "ñandú.xlsx"))
  return body
}
const post = (body: BodyInit, headers: Record<string, string> = {}) =>
  POST(
    new Request("http://localhost:3000/api/products/import", {
      method: "POST",
      headers: { host: "localhost:3000", origin: "http://localhost:3000", cookie, ...headers },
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
  fetchMock.mockImplementation(async () => Response.json({ previewId: "p" }, { status: 201 }))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  fetchMock.mockReset()
})

describe("subida de productos", () => {
  it("reenvía el archivo entero, de 5 MB, con la sesión de la persona", async () => {
    expect((await post(form(MAX_IMPORT_BYTES))).status).toBe(201)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/products\/import\/preview$/)
    expect(init.headers).toMatchObject({ "X-Client-Key": "k", Cookie: cookie })
    const sent = (await new Response(init.body, { headers: { "Content-Type": (init.headers as Record<string, string>)["Content-Type"] } }).formData()).get("file") as File
    expect([sent.name, sent.size]).toEqual(["ñandú.xlsx", MAX_IMPORT_BYTES])
  })

  it("otra web, o algo que no es un archivo, no pasa", async () => {
    expect((await post(form(), { origin: "https://evil.test" })).status).toBe(403)
    expect((await post("{}", { "content-type": "application/json" })).status).toBe(403)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("lo que pasa del tope se corta sin leerlo entero, aunque no declare su tamaño", async () => {
    const type = { "content-type": "multipart/form-data; boundary=x" }
    let sent = 0
    const endless = new ReadableStream({
      pull(c) {
        sent += 100_000
        c.enqueue(new Uint8Array(100_000))
      },
    })
    const res = await post(endless, type)
    expect(res.status).toBe(413)
    expect((await res.json()).message).toContain("5 MB")
    expect(sent).toBeLessThan(6_500_000)
    expect((await post("x", { ...type, "content-length": "99999999" })).status).toBe(413)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("los fallos de la API llegan tal cual, y si no responde se dice", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: { code: "IMPORT_BUSY" } }, { status: 429 }))
    const res = await post(form())
    expect([res.status, await res.json()]).toEqual([429, { error: { code: "IMPORT_BUSY" } }])
    fetchMock.mockRejectedValueOnce(new TypeError("fetch failed"))
    expect((await post(form())).status).toBe(502)
  })
})
