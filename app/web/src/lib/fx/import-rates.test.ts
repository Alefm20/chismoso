import { afterEach, describe, expect, it, vi } from "vitest"
import type { ImportRow } from "@/lib/api/fx-types"
import { CODE_TEXT } from "@/lib/api/api-errors"
import { importRates, MAX_FILE_BYTES, readRatesFile, toPreviewRow } from "./import-rates"

afterEach(() => vi.unstubAllGlobals())

const row = (over: Partial<ImportRow>): ImportRow => ({ line: 2, date: "2026-12-20", from: "USD", to: "CUP", rate: "420", status: "NUEVA", storedRate: null, errorCode: null, error: null, ...over })

describe("archivo de tasas", () => {
  it("el CSV va como texto y el Excel en base64, byte a byte", async () => {
    expect(await readRatesFile(new File(["fecha"], "Tasas.CSV"))).toEqual({ format: "csv", content: "fecha" })
    const bytes = Uint8Array.from({ length: 70_000 }, (_, i) => i % 256)
    const { format, content } = await readRatesFile(new File([bytes], "t.xlsx"))
    expect(format).toBe("xlsx")
    expect(Buffer.from(content, "base64").equals(Buffer.from(bytes))).toBe(true)
  })

  it("rechaza antes de subir lo que no se puede leer", async () => {
    await expect(readRatesFile(new File(["x"], "viejo.xls"))).rejects.toThrow(/\.xlsx/)
    await expect(readRatesFile(new File([], "vacio.csv"))).rejects.toThrow("El archivo está vacío.")
    await expect(readRatesFile(new File([new Uint8Array(MAX_FILE_BYTES + 1)], "g.xlsx"))).rejects.toThrow(/1,5 MB/)
  })
})

describe("filas de la vista previa", () => {
  it("nueva", () => {
    expect(toPreviewRow(row({}))).toMatchObject({ line: 2, errors: [], values: { date: "20 dic 2026", rate: "1 USD = 420.00 CUP" }, badge: { label: "Nueva" } })
  })

  it("ya existe: con otra tasa guardada, se ve; con la misma, no se alarma", () => {
    const different = toPreviewRow(row({ status: "EXISTE", storedRate: "415.0000" }))
    expect(different).toMatchObject({ skip: true, badge: { label: "Ya existe" } })
    expect(different.note).toBe("Está guardada con otra tasa: 415.00. El archivo no la cambia; si está mal, corrígela en la lista.")
    expect(toPreviewRow(row({ status: "EXISTE", storedRate: "420.0000" })).note).toBe("Con la misma tasa.")
  })

  it("error: con un texto claro y lo que trae el archivo tal cual", () => {
    const bad = toPreviewRow(row({ status: "ERROR", rate: "1.234", date: "31/12/2026", errorCode: "FX_AMBIGUOUS_RATE", error: "técnico" }))
    expect(bad.values).toEqual({ date: "31/12/2026", rate: "USD → CUP: 1.234" })
    expect(bad.errors[0]).toContain("miles o decimales")
    expect(toPreviewRow(row({ status: "ERROR", errorCode: "NUEVO", error: "Motivo de la API" })).errors).toEqual(["Motivo de la API"])
    expect(toPreviewRow(row({ status: "ERROR", errorCode: "NUEVO", date: null, from: null, to: null, rate: null })).values).toEqual({ date: "—", rate: "? → ?: —" })
  })
})

describe("importRates", () => {
  const input = { seriesKey: "BCC", format: "csv", content: "x", dryRun: true } as const
  it("un fallo de la API se explica en español", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ error: { code: "FX_PRINCIPAL_ONLY", message: "x" } }, { status: 403 })))
    await expect(importRates(input)).rejects.toMatchObject({ status: 403, message: CODE_TEXT.FX_PRINCIPAL_ONLY })
  })
  it("sin conexión lo dice", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))))
    await expect(importRates(input)).rejects.toThrow(/conexión/)
  })
})
