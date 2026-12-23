import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { ASSISTANT_TOPICS, topicsFor } from "./assistant-topics"

const MANIFEST = join(__dirname, "../../../../claude/tools.manifest.json")
const catalog = (JSON.parse(readFileSync(MANIFEST, "utf8")) as { tools: string[] }).tools
// Comprobación técnica: no es algo que se le pida al asistente.
const INTERNAL = ["system_health"]

const MEMORY = ["knowledge_context", "propose_knowledge", "list_active_plans"]
const labels = (tools: string[]) => topicsFor(tools).map((t) => t.label)

describe("temas del asistente", () => {
  it("toda tool del catálogo tiene tema y acción, una sola vez", () => {
    const covered = ASSISTANT_TOPICS.flatMap((t) => t.actions.flatMap((a) => a.tools))
    expect([...covered].sort()).toEqual(catalog.filter((t) => !INTERNAL.includes(t)).sort())
  })

  it("son 9 como mucho y ninguna acción enseña nombres internos ni se repite", () => {
    expect(ASSISTANT_TOPICS.length).toBeLessThanOrEqual(9)
    const actions = ASSISTANT_TOPICS.flatMap((t) => t.actions)
    for (const text of [...ASSISTANT_TOPICS.map((t) => t.label), ...actions.flatMap((a) => [a.label, a.prompt])]) {
      expect(text).not.toMatch(/_|\btools?\b/i)
    }
    expect(new Set(actions.map((a) => a.prompt)).size).toBe(actions.length)
    expect(new Set(actions.map((a) => a.label)).size).toBe(actions.length)
  })

  it("solo salen los temas y las acciones que la persona tiene", () => {
    const [rates, ...rest] = topicsFor(["get_rate", "convert_amount"])
    expect(rest).toEqual([])
    expect(rates.label).toBe("Tasas")
    expect(rates.actions.map((a) => a.label)).toEqual(["Consultar una tasa", "Convertir un importe"])
  })

  it("una tool desconocida o interna no añade nada", () => {
    expect(topicsFor(["propose_algo_nuevo", "system_health"])).toEqual([])
    expect(labels(["get_rate", "algo_nuevo"])).toEqual(["Tasas"])
  })

  it("memoria y planes: al final si hay varios temas, fuera si la pantalla tiene uno, solo si no hay otro", () => {
    expect(labels([...MEMORY, "get_rate", "search_products"])).toEqual(["Nuestros productos", "Tasas", "Memoria y planes"])
    expect(labels([...MEMORY, "get_rate"])).toEqual(["Tasas"])
    expect(labels(MEMORY)).toEqual(["Memoria y planes"])
  })
})
