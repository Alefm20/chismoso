import { describe, expect, it } from "vitest"
import { APPROVALS_HREF, DO_NOT_CONTACT_HREF, notificationHref, SEND_QUEUE_HREF } from "./notification-meta"

describe("notificationHref", () => {
  it("el aviso de sugerencias de un run lleva a Aprobaciones pendientes", () => {
    expect(notificationHref({ kind: "APPROVAL_PENDING", entityType: "AgentRun", link: "/agent?tab=runs&run=r1" })).toBe(APPROVALS_HREF)
  })
  it("la baja automática lleva a Configuración", () => {
    expect(notificationHref({ kind: "SEND_QUEUE", entityType: "MailContact", link: null })).toBe(DO_NOT_CONTACT_HREF)
  })
  it("un aviso de la cola (en cola, enviado, resultado desconocido) lleva a la cola de envíos", () => {
    expect(notificationHref({ kind: "SEND_QUEUE", entityType: "OutreachDraft", link: null })).toBe(SEND_QUEUE_HREF)
  })
  it("el resto usa el enlace de la API", () => {
    expect(notificationHref({ kind: "RUN_FAILED", entityType: "AgentRun", link: "/agent?tab=runs&run=r1" })).toBe("/agent?tab=runs&run=r1")
    expect(notificationHref({ kind: "KILL_SWITCH", entityType: null, link: null })).toBeNull()
  })
})

describe("notificationHref · INTERVIEW", () => {
  it("el recordatorio lleva al detalle de la entrevista", () => {
    expect(notificationHref({ kind: "INTERVIEW", entityType: "Interview", link: "/interviews/abc" })).toBe("/interviews/abc")
  })
  it("la propuesta detectada lleva a la pestaña Detectadas", () => {
    expect(notificationHref({ kind: "INTERVIEW", entityType: "InterviewProposal", link: "/interviews" })).toBe("/interviews?panel=detected")
  })
})
