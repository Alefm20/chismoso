// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cookiesOf, sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"

const cookie = await sessionCookie()
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie }), cookies: async () => cookiesOf(new Headers({ cookie })) }))
const actions = await import("./recipes")

const ID = "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22"
const TEST = "4f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22"
const calls: string[] = []
let answers: Record<string, () => Response> = {}
const error = (status: number, code: string) => () => Response.json({ error: { code, message: "Mensaje de la API" } }, { status })
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  calls.length = 0
  answers = {}
  vi.stubGlobal("fetch", async (req: Request) => {
    const key = `${req.method} ${new URL(req.url).pathname.replace(/^.*?(?=\/(channels|pages|strategies))/, "")}`
    calls.push(key)
    return (answers[key] ?? error(404, "NOT_FOUND"))()
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

const item = { title: "Panel", price: "10", currency: "USD", sku: null, brand: null, available: true, url: "https://demo.example/p/1", category: null, problems: [] }
const strategy = (over: object = {}) => () => Response.json({ id: ID, testing: null, lastTest: { id: TEST, passed: true, problems: [], sample: [item], ...over } })

describe("comprobar una web", () => {
  it("si ya está puesta no se vuelve a abrir", async () => {
    answers["GET /channels"] = () => Response.json([{ id: ID, name: "Demo", baseUrl: "https://www.demo.example/tienda" }])
    expect(await actions.checkWeb("https://demo.example/")).toMatchObject({ code: "CHANNEL_EXISTS", error: expect.stringContaining("Demo") })
    expect(calls).toEqual(["GET /channels"])
  })

  it("un bloqueo se explica y se intenta una sola vez", async () => {
    answers["GET /channels"] = () => Response.json([])
    answers["POST /pages/read"] = error(422, "ROBOTS")
    expect(await actions.checkWeb("https://demo.example/")).toMatchObject({ code: "ROBOTS", error: expect.stringContaining("robots.txt") })
    expect(calls).toEqual(["GET /channels", "POST /pages/read"])
  })

  it("una dirección que no es http no llega a la API", async () => {
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "https://ana:clave@demo.example/"]) expect(await actions.checkWeb(url)).toMatchObject({ code: "BAD_URL" })
    expect(calls).toEqual([])
  })
})

describe("aprobar", () => {
  it("solo la prueba que la persona vio", async () => {
    answers[`GET /strategies/${ID}`] = strategy()
    answers[`POST /strategies/${ID}/approve`] = () => Response.json({ id: ID, isActive: true }, { status: 201 })
    expect(await actions.approveVersion(ID, ID, 6)).toMatchObject({ code: "SAMPLE_CHANGED" })
    expect(calls).toEqual([`GET /strategies/${ID}`])
    expect(await actions.approveVersion(ID, TEST, 6)).toMatchObject({ error: null })
  })

  it("no se envía si faltan precios en más del 10 %, aunque la prueba valga para la API", async () => {
    answers[`GET /strategies/${ID}`] = strategy({ sample: [{ ...item, price: null }, item] })
    expect(await actions.approveVersion(ID, TEST, 6)).toMatchObject({ code: "SAMPLE_INCOMPLETE" })
    expect(calls).toEqual([`GET /strategies/${ID}`])
  })
})
