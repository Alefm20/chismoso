// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"
import { POST } from "./route"

const cookie = await sessionCookie()
const post = (origin: string, sent = cookie) => {
  const body = new FormData()
  body.append("file", new File([new Uint8Array(10)], "precios.xlsx"))
  body.append("currency", "CUP")
  return POST(new Request("http://localhost:3000/api/offers/import", { method: "POST", headers: { host: "localhost:3000", origin, cookie: sent }, body }), undefined)
}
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

it("reenvía el archivo y la moneda con la sesión de la persona", async () => {
  expect((await post("http://localhost:3000")).status).toBe(201)
  const [url, init] = fetchMock.mock.calls[0]
  expect(url).toMatch(/\/offers\/import\/preview$/)
  const headers = init.headers as Record<string, string>
  expect(headers).toMatchObject({ "X-Client-Key": "k", Cookie: cookie })
  const sent = await new Response(init.body, { headers: { "Content-Type": headers["Content-Type"] } }).formData()
  expect([(sent.get("file") as File).name, sent.get("currency")]).toEqual(["precios.xlsx", "CUP"])
})

it("otra web, o sin sesión, no pasa", async () => {
  expect((await post("https://evil.test")).status).toBe(403)
  expect((await post("http://localhost:3000", "")).status).toBe(401)
  expect(fetchMock).not.toHaveBeenCalled()
})
