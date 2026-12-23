import { describe, expect, it } from "vitest"
import type { SummaryActivityItem } from "@/lib/api/summary-types"
import { attentionConfig, describeActivity, relativeTime } from "./summary-format"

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
  it("un aviso desconocido se muestra igualmente", () => {
    expect(attentionConfig("algo_nuevo").text(2)).toBe("algo nuevo: 2")
    expect(attentionConfig("algo_nuevo").href).toBe("/agent")
  })
})

describe("describeActivity", () => {
  it("muestra la acción con su sujeto, si lo hay", () => {
    expect(describeActivity(item({ action: "plan.approved", subject: "Comparar precios" }))).toBe("plan.approved: Comparar precios")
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
