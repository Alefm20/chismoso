import { describe, expect, it } from "vitest"
import type { Category, Market } from "@/lib/api/catalog-types"
import { parseDecimal } from "@/lib/format"
import { attributeFields, attributeText, CATALOG_PERMISSION, categoryOptions, editableQty, formatQty, measure, readAttributes, readQty, subtreeOf } from "./products-utils"

const ENERGIA = {
  type: "object",
  "x-comparable": "potencia_w",
  required: ["potencia_w"],
  properties: {
    potencia_w: { type: "number", minimum: 0, title: "Potencia (W)" },
    tecnologia: { type: "string", enum: ["mono", "poli"] },
    incluye_chip: { type: "boolean" },
    compatibles: { type: "array", items: { type: "string" } },
    medidas: { type: "array", items: { type: "number" } },
    paginas: { type: "integer" },
    raro: { type: "object" },
  },
}
const cat = (id: string, name: string, path: string, parentId: string | null = null, productCount = 0): Category => ({ id, name, path, parentId, productCount, marketKey: path.split("/")[0], depth: path.split("/").length - 2 })
const CATS = [cat("i", "Inversores", "energia/inversores"), cat("h", "Híbridos", "energia/inversores/hibridos", "i", 3), cat("ix", "Inversores viejos", "energia/inversores-viejos"), cat("l", "Láser", "toners/laser")]
const MARKETS = [{ key: "energia", name: "Energía" }, { key: "toners", name: "Tóners" }] as Market[]

describe("cantidades", () => {
  it("se enseñan exactas y sin ceros de sobra", () => {
    expect(formatQty("12.0000")).toBe("12")
    expect(formatQty("1600.5000")).toBe("1,600.5")
    expect(formatQty("99999999999999.9999")).toBe("99,999,999,999,999.9999")
    expect(formatQty(null)).toBe("—")
  })

  it("lo que sale en el campo de editar se vuelve a leer igual", () => {
    for (const v of ["0.0000", "12.5000", "1.2340", "123.4560", "1234.5670", "0.1250", "1234.0000", "99999999999999.9999"]) {
      const again = parseDecimal(editableQty(v), { maxFraction: 4 })
      expect(again.problem, v).toBeNull()
      expect(formatQty(again.value), v).toBe(formatQty(v))
    }
  })

  it("vacío es cero; lo ambiguo, lo negativo y más de 4 decimales no valen", () => {
    expect(readQty("")).toEqual({ value: "0" })
    expect(readQty("1234,5")).toEqual({ value: "1234.5" })
    expect(readQty("1.234").error).toContain("dos maneras")
    expect(readQty("-1").error).toContain("negativa")
    expect(readQty("1.23456").error).toContain("4 decimales")
  })

  it("la medida lleva su unidad", () => {
    expect(measure("550.0000", "USD/W")).toBe("550 W")
    expect(measure("5.1200", "USD/kWh")).toBe("5.12 kWh")
    expect(measure(null, "USD/kWh")).toBe("Falta la capacidad (kWh)")
    expect(measure(null, "USD/W")).toBe("Falta el dato (W)")
  })
})

describe("datos de cada tipo de producto", () => {
  const fields = attributeFields(ENERGIA)
  it("los campos salen del tipo, no del código", () => {
    expect(fields.map((f) => [f.key, f.label, f.type, f.required, f.comparable])).toEqual([
      ["potencia_w", "Potencia (W)", "number", true, true],
      ["tecnologia", "tecnologia", "string", false, false],
      ["incluye_chip", "incluye_chip", "boolean", false, false],
      ["compatibles", "compatibles", "array", false, false],
      ["medidas", "medidas", "array", false, false],
      ["paginas", "paginas", "integer", false, false],
    ])
    expect(fields[1].options).toEqual(["mono", "poli"])
    expect(attributeFields(undefined)).toEqual([])
  })

  it("lee el formulario, con el error en su campo", () => {
    expect(readAttributes(fields, { potencia_w: "550", tecnologia: "mono", incluye_chip: "true", compatibles: "A, B,", medidas: "1,5" })).toEqual({
      attributes: { potencia_w: 550, tecnologia: "mono", incluye_chip: true, compatibles: ["A", "B"], medidas: [1, 5] },
      errors: {},
    })
    expect(readAttributes(fields, { potencia_w: " " }).errors).toEqual({ "attributes.potencia_w": "Campo obligatorio" })
    expect(readAttributes(fields, { potencia_w: "mucha" }).errors["attributes.potencia_w"]).toMatch(/número/)
    expect(readAttributes(fields, { potencia_w: "1.600" }).errors["attributes.potencia_w"]).toContain("dos maneras")
    expect(readAttributes(fields, { potencia_w: "-1" }).errors["attributes.potencia_w"]).toContain("negativa")
    expect(readAttributes(fields, { potencia_w: "1", paginas: "1,5" }).errors["attributes.paginas"]).toContain("sin decimales")
    expect(readAttributes(fields, { potencia_w: "1", medidas: "1, x" }).errors["attributes.medidas"]).toMatch(/números/)
  })

  it("se leen en palabras", () => {
    expect([true, false, ["a", "b"], 1600.5, "x", null].map(attributeText)).toEqual(["Sí", "No", "a, b", "1,600.5", "x", "—"])
  })
})

describe("categorías", () => {
  it("cada opción dice dónde está; sin tipo elegido, también de qué tipo es", () => {
    expect(categoryOptions(CATS, MARKETS, "energia").map((o) => o.label)).toEqual(["Inversores", "Inversores › Híbridos", "Inversores viejos"])
    expect(categoryOptions(CATS, MARKETS).map((o) => o.label)).toEqual(["Energía › Inversores", "Energía › Inversores › Híbridos", "Energía › Inversores viejos", "Tóners › Láser"])
  })

  it("lo que cuelga de una no incluye a otra que solo empieza igual", () => {
    expect(subtreeOf(CATS, CATS[0]).map((c) => c.id)).toEqual(["i", "h"])
  })
})

it("cada acción tiene su permiso", () => {
  expect(CATALOG_PERMISSION).toEqual({
    product: { create: "catalogo.editar", update: "catalogo.editar", archive: "catalogo.editar", import: "catalogo.editar" },
    category: { create: "catalogo.editar", update: "catalogo.maestro", archive: "catalogo.maestro" },
    model: { create: "catalogo.editar", update: "catalogo.maestro", archive: "catalogo.maestro" },
    market: { update: "catalogo.maestro" },
  })
})
