import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import type { SummaryActivityItem } from "@/lib/api/summary-types"
import { actorLabel, attentionConfig, describeActivity, relativeTime } from "./summary-format"

const ACTIONS = [
  ...["proposed", "approved", "rejected", "started", "done", "failed", "cancelled", "needs_attention"].map((a) => `agent_plan.${a}`),
  ...["completed", "failed"].map((a) => `agent_run.${a}`),
  ...["created", "pause", "resume", "stop"].map((a) => `agent_goal.${a}`),
  ...["created", "confirmed", "rejected", "failed"].map((a) => `assistant.proposal.${a}`),
  "system_settings.updated",
]

const item = (over: Partial<SummaryActivityItem>): SummaryActivityItem => ({
  id: "1",
  action: "x",
  actorType: "PERSON",
  actorId: "web",
  entityType: "AgentPlan",
  entityId: "e1",
  subject: null,
  detail: null,
  occurredAt: new Date().toISOString(),
  ...over,
})

describe("attentionConfig", () => {
  it("redacta las tareas fallidas y lleva a su pestaña", () => {
    expect(attentionConfig("failed_tasks").text(1)).toBe("1 tarea fallida esta semana")
    expect(attentionConfig("failed_tasks").href).toBe("/agent?tab=tasks")
  })
  it.each([
    ["pending_plans", "1 plan espera tu aprobación", "3 planes esperan tu aprobación", "/agent?tab=planes"],
    ["plans_attention", "1 plan necesita tu atención", "3 planes necesitan tu atención", "/agent?tab=planes"],
    ["pending_proposals", "1 acción espera tu confirmación", "3 acciones esperan tu confirmación", "/agent?tab=approvals"],
    ["unread_notifications", "1 aviso sin leer", "3 avisos sin leer", "/notifications?filter=unread"],
  ])("redacta %s y lleva a donde se resuelve", (key, one, many, href) => {
    expect(attentionConfig(key).text(1)).toBe(one)
    expect(attentionConfig(key).text(3)).toBe(many)
    expect(attentionConfig(key).href).toBe(href)
  })
  it("un aviso desconocido se muestra igualmente", () => {
    expect(attentionConfig("algo_nuevo").text(2)).toBe("algo nuevo: 2")
    expect(attentionConfig("algo_nuevo").href).toBe("/agent")
  })
})

describe("actorLabel", () => {
  it("«Tú» solo si lo hizo quien mira", () => {
    expect(actorLabel(item({ actorId: "ana" }), "ana")).toBe("Tú")
    expect(actorLabel(item({ actorId: "luis" }), "ana")).toBe("Otra persona")
    expect(actorLabel(item({ actorId: null }), "ana")).toBe("Una persona")
    expect(actorLabel(item({ actorType: "AGENT", actorId: "ana" }), "ana")).toBe("El asistente")
  })
})

describe("describeActivity", () => {
  it.each(ACTIONS)("%s se cuenta en español, sin el código", (action) => {
    const text = describeActivity(item({ action, subject: "Comparar precios" }))
    expect(text).toMatch(/^[A-ZÁÉÍÓÚ][a-záéíóúñ ]+: Comparar precios$/)
  })
  it("cubre justo los códigos que publica la API", () => {
    const source = readFileSync(join(__dirname, "../../../../../api/src/modules/summary/summary.schemas.ts"), "utf8")
    const list = /ACTIVITY_ACTIONS = \[([\s\S]*?)\]/.exec(source)![1]
    expect([...list.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort()).toEqual([...ACTIONS].sort())
  })
  it("una acción nueva se muestra tal cual, con su sujeto si lo hay", () => {
    expect(describeActivity(item({ action: "agent_plan.done", subject: null }))).toBe("Plan terminado")
    expect(describeActivity(item({ action: "algo.nuevo", subject: "X" }))).toBe("algo.nuevo: X")
    expect(describeActivity(item({ action: "algo.nuevo" }))).toBe("algo.nuevo")
  })
})

describe("relativeTime", () => {
  const now = new Date("2026-11-24T12:00:00Z")
  it("expresa lo reciente en unidades naturales", () => {
    expect(relativeTime("2026-11-24T11:59:40Z", now)).toBe("ahora mismo")
    expect(relativeTime("2026-11-24T11:00:00Z", now)).toBe("hace 1 hora")
    expect(relativeTime("2026-11-22T12:00:00Z", now)).toBe("anteayer")
    expect(relativeTime("2026-11-21T12:00:00Z", now)).toBe("hace 3 días")
  })
})
