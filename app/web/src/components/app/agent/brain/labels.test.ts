import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { actorName } from "@/lib/format/actor"
import { ANA, LUIS } from "@/lib/session/session.test-data"
import { history, summary } from "./fixtures.test-data"
import {
  countByLabel,
  groupTypes,
  nodeName,
  originName,
  relationLabel,
  RELATION_LABELS,
  sourceEventLabel,
  TYPE_LABELS,
  typeLabel,
} from "./labels"

// Lista fijada de S12-A (DOC-049). Ampliarla allí es ampliarla aquí.
const S12A_TYPES = ["COMPANY_SELF", "COMPETITOR", "PRODUCT", "CATEGORY", "BRAND", "MARKET", "CHANNEL", "RECIPE", "PRICE_EVENT", "TREND", "REPORT", "DECISION", "FACT", "PREFERENCE", "CONVERSATION", "PLAN"]
const S12A_RELATIONS = ["OFFERS", "EQUIVALENT_TO", "BELONGS_TO", "COMPETES_WITH", "SELLS", "READS_FROM", "CHANGED_PRICE", "SUPPORTS", "DERIVED_FROM", "MENTIONS"]

const catalog = readFileSync(join(__dirname, "../../../../../../api/src/modules/knowledge/knowledge.catalog.ts"), "utf8")
const listOf = (name: string) => [...new RegExp(`${name} = \\[([^\\]]*)\\]`).exec(catalog)![1].matchAll(/'([^']+)'/g)].map((m) => m[1])

describe("nombres de tipos y relaciones", () => {
  it.each([...new Set([...S12A_TYPES, ...listOf("NODE_TYPES")])])("%s tiene nombre en español y grupo", (type) => {
    expect(TYPE_LABELS).toHaveProperty(type)
    expect(typeLabel(type)).not.toBe("Otro dato")
    expect(groupTypes([type])[0].group).not.toBe("Otros")
  })
  it.each([...new Set([...S12A_RELATIONS, ...listOf("RELATIONS")])])("la relación %s se lee en los dos sentidos", (relation) => {
    expect(RELATION_LABELS).toHaveProperty(relation)
    for (const text of [relationLabel(relation), relationLabel(relation, "in")]) expect(text).toMatch(/^[a-záéíóúñ ]+$/)
  })
  it("lo que la web no conoce lleva un nombre genérico, nunca el código", () => {
    for (const code of ["COSA_NUEVA", "constructor", "toString", ""]) {
      expect(typeLabel(code)).toBe("Otro dato")
      expect(relationLabel(code)).toBe("relacionado con")
      expect(relationLabel(code, "in")).toBe("relacionado con")
    }
    expect(sourceEventLabel("ALGO_RARO")).toBe("Novedad registrada")
  })
  it("agrupa con sentido, en orden fijo, y deja lo desconocido al final", () => {
    expect(groupTypes(["COSA_NUEVA", "Plan", "PRODUCT", "COMPETITOR", "MARKET"])).toEqual([
      { group: "Mercado", types: ["MARKET", "COMPETITOR"] },
      { group: "Productos", types: ["PRODUCT"] },
      { group: "Actividad", types: ["Plan"] },
      { group: "Otros", types: ["COSA_NUEVA"] },
    ])
  })
  it("suma en una sola fila los tipos que se llaman igual, también los desconocidos", () => {
    const row = (type: string, total: number) => ({ type, total, byStatus: { CONFIRMED: total, INFERRED: 0, PENDING: 0, REJECTED: 0, OBSOLETE: 0 } })
    const rows = countByLabel([row("RARO_A", 2), row("RARO_B", 3), row("Plan", 1), row("PLAN", 4)])
    expect(rows.map((r) => [r.group, r.label, r.total, r.byStatus.CONFIRMED])).toEqual([
      ["Actividad", "Plan", 5, 5],
      ["Otros", "Otro dato", 5, 5],
    ])
  })
})

describe("quién", () => {
  it("«Tú» solo si es la propia persona", () => {
    expect(actorName({ actorType: "PERSON", actorId: ANA }, ANA)).toBe("Tú")
    expect(actorName({ actorType: "PERSON", actorId: LUIS }, ANA)).toBe("Otra persona")
    expect(actorName({ actorType: "PERSON", actorId: null }, ANA)).toBe("Una persona")
    expect(actorName({ actorType: "PERSON", actorId: null }, null)).toBe("Una persona")
    expect(actorName({ actorType: "AGENT", actorId: ANA }, ANA)).toBe("El asistente")
    expect(actorName({ actorType: "OTRO", actorId: ANA }, ANA)).toBe("El sistema")
  })
  it("el origen «persona» es «Tú» solo si la última corrección es suya", () => {
    const corrected = (actorId: string) => history({ action: "knowledge.node.correct", actorId })
    expect(originName("USER")).toBe("Una persona")
    expect(originName("USER", [corrected(ANA)], ANA)).toBe("Tú")
    expect(originName("USER", [corrected(LUIS), corrected(ANA)], ANA)).toBe("Otra persona")
    expect(originName("AGENT", [corrected(ANA)], ANA)).toBe("El asistente")
  })
  it("la raíz de la memoria es la empresa, no «Yo»", () => {
    expect(nodeName(summary({ type: "Person", key: "me", label: "Yo" }))).toBe("Nuestra empresa")
    expect(nodeName(summary({ label: "Yo" }))).toBe("Yo")
  })
})
