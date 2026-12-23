// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"
import { GET as LIST } from "./route"
import { GET as ONE } from "./[id]/route"

const cookie = await sessionCookie()
const ID = "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22"
const req = (path: string) => new Request(`http://localhost:3000${path}`, { headers: { cookie } })
const one = (id: string) => ONE(req(`/api/assistant/proposals/${id}`), { params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("API_URL", "http://api.invalid")
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it("pide solo las pendientes, con la sesión de la persona y sin guardar la respuesta", async () => {
  const api = vi.fn<typeof fetch>(async () => Response.json([]))
  vi.stubGlobal("fetch", api)
  const res = await LIST(req("/api/assistant/proposals?status=CONFIRMED"), {})
  expect(res.status).toBe(200)
  expect(res.headers.get("cache-control")).toMatch(/no-store/)
  const [url, init] = api.mock.calls[0]
  expect(url).toBe("http://api.invalid/assistant/proposals?status=PENDING")
  expect((init?.headers as Record<string, string>).Cookie).toContain("authjs.session-token=")
})

it("una propuesta: pasa el estado de la API tal cual (404, 403) y rechaza un id que no lo es", async () => {
  const api = vi.fn<typeof fetch>(async () => Response.json({ error: { code: "X" } }, { status: 404 }))
  vi.stubGlobal("fetch", api)
  expect((await one(ID)).status).toBe(404)
  expect(api.mock.calls[0][0]).toBe(`http://api.invalid/assistant/proposals/${ID}`)
  expect((await one("../users")).status).toBe(400)
  expect(api).toHaveBeenCalledTimes(1)
})

it("si la API no responde, 502", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("caída"))))
  expect((await one(ID)).status).toBe(502)
})
