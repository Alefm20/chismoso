import { describe, expect, it } from "vitest"
import { APPROVALS_HREF, notificationHref } from "./notification-meta"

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
