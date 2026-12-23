import { afterEach, describe, expect, it, vi } from "vitest"
import type { ImportPreviewRow } from "@/lib/api/catalog-types"
import { CODE_TEXT } from "@/lib/api/api-errors"
import { checkImportFile, MAX_IMPORT_BYTES, previewImport, toPreviewRow } from "./import-products"

const row = (over: Partial<ImportPreviewRow> = {}): ImportPreviewRow => ({ row: 7, sku: "00012", name: "Panel", stockOnHand: "4.0000", skuGenerated: false, errors: [], match: null, ...over })
afterEach(() => vi.unstubAllGlobals())

describe("el archivo antes de subirlo", () => {
  it("solo .xlsx, con algo dentro y de 5 MB como mucho", () => {
    expect(checkImportFile({ name: "precios.XLSX", size: MAX_IMPORT_BYTES })).toBeNull()
    expect(checkImportFile({ name: "precios.csv", size: 10 })).toMatch(/xlsx/)
    expect(checkImportFile({ name: "precios.xls", size: 10 })).toMatch(/xlsx/)
    expect(checkImportFile({ name: "vacio.xlsx", size: 0 })).toMatch(/vacío/)
    expect(checkImportFile({ name: "grande.xlsx", size: MAX_IMPORT_BYTES + 1 })).toMatch(/5 MB/)
  })
})

describe("cada fila dice qué le pasará", () => {
  it("nueva: el SKU conserva sus ceros", () => {
    expect(toPreviewRow(row())).toMatchObject({ line: 7, values: { sku: "00012", name: "Panel", stock: "4", model: "—" }, errors: [], skip: false, badge: { label: "Nuevo" } })
  })

  it("la que ya está se omite: no es un error", () => {
    const seen = toPreviewRow(row({ errors: ["El SKU ya existe en tu catálogo"] }))
    expect(seen).toMatchObject({ errors: [], skip: true, badge: { label: "Ya está" } })
    expect(seen.note).toMatch(/existencias no cambian/)
  })

  it("con error, lleva todos los motivos y no enseña unas existencias que no se leyeron", () => {
    const seen = toPreviewRow(row({ errors: ["El stock no es un número", "El SKU ya existe en tu catálogo"], stockOnHand: "0.0000" }))
    expect(seen).toMatchObject({ skip: false, badge: { label: "Error" }, values: { stock: "—" } })
    expect(seen.errors).toEqual(["Las existencias no son un número.", "Ya tienes un producto con ese SKU."])
  })

  it("un motivo que no conocemos llega tal cual", () => {
    expect(toPreviewRow(row({ errors: ["Falta el nombre"] })).errors).toEqual(["Falta el nombre"])
  })

  it("dice con qué marca y modelo se une y si el SKU lo pusimos nosotros", () => {
    const seen = toPreviewRow(row({ skuGenerated: true, match: { masterProductId: "x", brand: "Demo", model: "SX-550", by: "alias" } }))
    expect(seen.values.model).toBe("Demo SX-550")
    expect(seen.note).toMatch(/nombre/)
  })
})

describe("subida", () => {
  it("va como multipart en «file», sin fijar Content-Type", async () => {
    const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => Response.json({ previewId: "p" }, { status: 201 }))
    vi.stubGlobal("fetch", fetchMock)
    const file = new File(["x"], "p.xlsx")
    expect(await previewImport(file)).toEqual({ previewId: "p" })
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("/api/products/import")
    expect(init.headers).toBeUndefined()
    expect(((init.body as FormData).get("file") as File).name).toBe("p.xlsx")
  })

  it.each(["IMPORT_BUSY", "IMPORT_UNREADABLE", "IMPORT_NO_HEADER"])("%s se explica", async (code) => {
    vi.stubGlobal("fetch", async () => Response.json({ error: { code, message: "x" } }, { status: 422 }))
    await expect(previewImport(new File(["x"], "p.xlsx"))).rejects.toMatchObject({ message: CODE_TEXT[code] })
    expect(CODE_TEXT[code]).toBeTruthy()
  })

  it("un archivo que no vale no se sube, y sin conexión se dice", async () => {
    const fetchMock = vi.fn(async () => Promise.reject(new TypeError("x")))
    vi.stubGlobal("fetch", fetchMock)
    await expect(previewImport(new File(["x"], "p.csv"))).rejects.toThrow(/xlsx/)
    expect(fetchMock).not.toHaveBeenCalled()
    await expect(previewImport(new File(["x"], "p.xlsx"))).rejects.toThrow(/conexión/)
  })
})
