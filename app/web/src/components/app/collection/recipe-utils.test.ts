// @vitest-environment node
import { describe, expect, it } from "vitest"
import type { RecipeTest, RecipeVersion, SampleItem } from "@/lib/api/recipe-types"
import { approvalBlocks, compareSamples, fieldReports, pendingVersion } from "./recipe-utils"

const item = (n: number, over: Partial<SampleItem> = {}): SampleItem => ({ url: `https://demo.example/p/${n}`, title: `Panel ${n}`, price: "10.00", currency: "USD", sku: null, brand: null, available: true, category: null, problems: [], ...over })
const sample = (total: number, bad: number, over: Partial<SampleItem>) => Array.from({ length: total }, (_, n) => item(n, n < bad ? over : {}))
const test = (items: SampleItem[], over: Partial<RecipeTest> = {}): RecipeTest => ({
  id: "t1", createdAt: "2026-12-23T12:00:00.000Z", passed: true, problems: [], sample: items, errors: [],
  found: items.length, withPrice: items.length, withTitle: items.length, withErrors: 0, skipped: 0, pagesRead: 2, stopReason: "COMPLETED", complete: true, seconds: 9, ...over,
})
const version = (n: number, over: Partial<RecipeVersion> = {}): RecipeVersion => ({
  id: `s${n}`, channel: { id: "h1", name: "Demo" }, version: n, status: "BORRADOR", isActive: false, createdBy: "AGENTE", parentVersion: null, reason: null, createdAt: "2026-12-23T12:00:00.000Z", approvedBy: null, approvedAt: null, canApprove: false, canRestore: false, testing: null, testError: null, lastTest: null, ...over,
})

describe("aprobar una muestra", () => {
  it.each([{ price: null }, { currency: null }, { url: null }, { url: "javascript:alert(1)" }])("con %j en más del 10 % no se puede", (over) => {
    expect(approvalBlocks(test(sample(20, 3, over)))).toHaveLength(1)
    expect(approvalBlocks(test(sample(20, 2, over)))).toEqual([])
  })

  it("sin prueba, sin productos o con la prueba fallida, tampoco", () => {
    expect(approvalBlocks(null)).toHaveLength(1)
    expect(approvalBlocks(test([]))).toHaveLength(1)
    expect(approvalBlocks(test(sample(5, 0, {}), { passed: false, problems: ["Pocos productos"] }))).toEqual(["Pocos productos"])
    expect(approvalBlocks(test(sample(5, 0, {}), { passed: false }))).toHaveLength(1)
  })
})

describe("fallos por campo", () => {
  it("dice cuántos y por qué, y no cuenta un dato opcional que la tienda no publica", () => {
    const items = [item(1, { price: null, problems: [{ field: "price", code: "AMBIGUOUS" }] }), item(2, { price: null }), item(3, { brand: null })]
    expect(fieldReports(items)).toEqual([
      { field: "price", affected: 2, blocks: true, reasons: [{ text: expect.stringMatching(/punto o la coma/), count: 1 }, { text: "no aparece en la página", count: 1 }] },
    ])
  })
})

describe("versiones", () => {
  it("compara los mismos productos por su dirección", () => {
    const { common, changes } = compareSamples([item(1), item(2)], [item(1, { price: "12.00" }), item(2), item(3)])
    expect(common).toBe(2)
    expect(changes).toEqual([{ url: "https://demo.example/p/1", title: "Panel 1", before: "10.00 USD", after: "12.00 USD" }])
  })

  it("espera decisión la más nueva sin aprobar, nunca una anterior a la que está en uso", () => {
    expect(pendingVersion([version(1), version(3), version(2)])?.version).toBe(3)
    expect(pendingVersion([version(1), version(2, { status: "APROBADA", isActive: true })])).toBeNull()
    expect(pendingVersion([version(2, { status: "APROBADA", isActive: true }), version(3, { status: "RETIRADA" })])).toBeNull()
  })
})
