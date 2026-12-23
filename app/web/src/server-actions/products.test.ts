// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cookiesOf, sessionCookie, TEST_SECRET } from "@/lib/session/session.test-data"

const cookie = await sessionCookie()
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie }), cookies: async () => cookiesOf(new Headers({ cookie })) }))
const actions = await import("./products")

const ID = "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22"
const fetchMock = vi.fn<(req: Request) => Promise<Response>>()
const fail = (status: number, code: string, details?: object) => fetchMock.mockImplementation(async () => Response.json({ error: { code, message: "El producto maestro no existe", details } }, { status }))
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubGlobal("fetch", fetchMock)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  fetchMock.mockReset()
})

describe("acciones de productos", () => {
  it("al repetir un SKU dice cuál es y si está archivado", async () => {
    fail(409, "SKU_EXISTS", { productId: ID, archived: true })
    expect(await actions.createProduct({ sku: "1", name: "x", stockOnHand: "0", masterProductId: null })).toMatchObject({ code: "SKU_EXISTS", details: { productId: ID, archived: true } })
  })

  it("solo la empresa principal cambia lo común, y se dice sin jerga", async () => {
    fail(403, "PRINCIPAL_ONLY")
    const { error } = await actions.archiveCategory(ID)
    expect(error).toMatch(/empresa principal/)
    expect(error).not.toMatch(/maestro/)
  })

  it("vista previa caducada: no afirma que no se importó, que quizá sí", async () => {
    fail(404, "NOT_FOUND")
    const { error } = await actions.commitImport(ID, true)
    expect(error).toMatch(/Vuelve a subir el archivo/)
    expect(error).not.toMatch(/no se ha importado/i)
  })

  it("un identificador que no vale no llega a la API", async () => {
    for (const r of [await actions.getProduct("../users"), await actions.updateProduct("x", {}), await actions.archiveProduct("x"), await actions.commitImport("x", true), await actions.updateModel("x", {}), await actions.renameCategory("x", "y"), await actions.archiveCategory("x")]) expect(r).toMatchObject({ status: 400 })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
