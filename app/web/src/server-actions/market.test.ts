// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cookiesOf, sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"

const cookie = await sessionCookie()
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie }), cookies: async () => cookiesOf(new Headers({ cookie })) }))
const actions = await import("./market")

const ID = "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22"
const fetchMock = vi.fn<(req: Request) => Promise<Response>>()
const fail = (status: number, code: string, message = "Mensaje de la API") => fetchMock.mockImplementation(async () => Response.json({ error: { code, message } }, { status }))
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  fetchMock.mockReset()
})

describe("acciones de competencias y ofertas", () => {
  it("sin las claves de cifrado, se dice qué pasa y que lo demás funciona", async () => {
    fail(503, "CONTACTS_NOT_CONFIGURED")
    for (const r of [await actions.readContacts(ID), await actions.readSeller(ID), await actions.createContact(ID, { phone: "+53 5000 0000" })]) {
      expect(r).toMatchObject({ status: 503, code: "CONTACTS_NOT_CONFIGURED" })
      expect(r.error).toMatch(/contactos/)
      expect(r.error).toMatch(/Lo demás funciona/)
    }
  })

  it("un precio nunca sale sin su moneda", async () => {
    expect(await actions.updateOffer(ID, { price: "10" })).toMatchObject({ status: 400 })
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockImplementation(async () => Response.json({ priceUpdate: null }))
    await actions.updateOffer(ID, { price: "10", currency: "CUP", date: "2026-12-01" })
    expect(await fetchMock.mock.calls[0][0].json()).toEqual({ price: "10", currency: "CUP", date: "2026-12-01" })
  })

  it("lo que ya no existe se dice según lo que se buscaba", async () => {
    fail(404, "NOT_FOUND")
    expect((await actions.getCompetitor(ID)).error).toMatch(/Esta competencia no existe/)
    expect((await actions.getOffer(ID)).error).toMatch(/Esta oferta no existe/)
  })

  it("un identificador que no vale no llega a la API", async () => {
    const bad = "../users"
    const all = [
      actions.getCompetitor(bad), actions.updateCompetitor(bad, {}), actions.archiveCompetitor(bad), actions.readContacts(bad), actions.createContact(bad, {}), actions.updateContact(ID, bad, {}), actions.updateContact(bad, ID, {}),
      actions.archiveContact(ID, bad), actions.archiveContact(bad, ID), actions.getOffer(bad), actions.updateOffer(bad, {}), actions.readSeller(bad), actions.getProductMarket(bad),
    ]
    for (const r of await Promise.all(all)) expect(r).toMatchObject({ status: 400 })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
