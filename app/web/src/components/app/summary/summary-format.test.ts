import { readFileSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import type { SummaryActivityItem } from "@/lib/api/summary-types"
import { actorLabel, attentionConfig, changeText, describeActivity, relativeTime, splitAttention } from "./summary-format"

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
    ["pending_recipes", "1 web espera que apruebes cómo se lee", "3 webs esperan que apruebes cómo se leen", "/collection?state=pending"],
    ["stale_rates", "1 tasa de cambio está antigua", "3 tasas de cambio están antiguas", "/rates"],
    ["pending_matches", "1 oferta espera que confirmes su producto", "3 ofertas esperan que confirmes su producto", "/matching"],
    ["broken_channels", "1 web no se puede leer", "3 webs no se pueden leer", "/collection?health=ROTO&state=active"],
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

describe("splitAttention", () => {
  const attention = [
    { key: "pending_proposals", count: 1, severity: "warning" as const },
    { key: "broken_channels", count: 2, severity: "error" as const },
    { key: "pending_recipes", count: 1, severity: "warning" as const },
  ]
  const as = (...permissions: string[]) => splitAttention(attention, (p) => permissions.includes(p))

  it("separa lo que puede decidir de lo que solo le conviene saber", () => {
    const { decide, know } = as("ia.usar", "ia.aprobar", "canales.ver", "estrategias.aprobar")
    expect(decide.map((e) => e.key)).toEqual(["pending_proposals", "pending_recipes"])
    expect(know.map((e) => e.key)).toEqual(["broken_channels"])
  })
  it("a quien no aprueba no le dice que espera su decisión, ni le enlaza una pantalla que no puede abrir", () => {
    const { decide, know } = as("ia.usar")
    expect(decide).toEqual([])
    expect(know[0]).toMatchObject({ text: "1 acción que pediste espera a quien aprueba", href: "/agent?tab=approvals" })
    expect(know[1].href).toBeNull()
  })
})

describe("changeText", () => {
  it("con signo, y nada si no se puede comparar", () => {
    expect([changeText(-3.8), changeText(12), changeText(0), changeText(null)]).toEqual(["−3.8\u00a0%", "+12\u00a0%", "0\u00a0%", null])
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
