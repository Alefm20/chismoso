import { describe, expect, it } from "vitest"
import { APPROVALS_HREF, kindLabel, notificationHref, notificationWhen } from "./notification-meta"

describe("notificationHref", () => {
  it("el aviso de sugerencias de un run lleva a Aprobaciones pendientes", () => {
    expect(notificationHref({ kind: "APPROVAL_PENDING", entityType: "AgentRun", link: "/agent?tab=runs&run=r1" })).toBe(APPROVALS_HREF)
  })
  it("el de una propuesta por aprobar, también; el de su resultado, a la conversación", () => {
    expect(notificationHref({ kind: "PROPOSAL_PENDING", entityType: "ActionProposal", link: "/agent" })).toBe(APPROVALS_HREF)
    expect(notificationHref({ kind: "PROPOSAL_PENDING", entityType: "ActionProposal", link: "/assistant" })).toBe("/assistant")
  })
  it("el resto usa el enlace de la API", () => {
    expect(notificationHref({ kind: "RUN_FAILED", entityType: "AgentRun", link: "/agent?tab=runs&run=r1" })).toBe("/agent?tab=runs&run=r1")
    expect(notificationHref({ kind: "KILL_SWITCH", entityType: null, link: null })).toBeNull()
  })
})

describe("notificationWhen", () => {
  const now = new Date("2026-12-23T12:00:00Z")
  const createdAt = "2026-12-20T12:00:00Z"
  it("dice la última vez y cuántas fueron; sin repetir, solo cuándo", () => {
    expect(notificationWhen({ count: 3, lastAt: "2026-12-23T11:00:00Z", createdAt }, now)).toBe("3 veces, la última hace 1 hora")
    expect(notificationWhen({ count: 1, lastAt: null, createdAt }, now)).toBe("hace 3 días")
  })
  it("un tipo desconocido no sale en bruto", () => {
    expect(kindLabel({ kind: "PRICE_CHANGED", entityType: "tenant_product" })).toBe("Cambio de precio")
    expect(kindLabel({ kind: "ALGO_NUEVO", entityType: null })).toBe("Aviso")
    expect(kindLabel({ kind: "RUN_FAILED", entityType: "exchange_rate_series" })).toBe("Tasa antigua")
    expect(kindLabel({ kind: "RUN_FAILED", entityType: "source_channel" })).toBe("Ejecución fallida")
  })
})
