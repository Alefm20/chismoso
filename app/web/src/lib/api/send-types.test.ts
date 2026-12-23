import { describe, expect, it } from "vitest"
import { formatDate, formatDateTime, pendingAttemptId, formatSendTime, queuedLabel, queueReasonText, validateSendLimits } from "./send-types"

const ok = {
  perDay: "20",
  domainCooldownDays: "3",
  unsubscribeLine: "Responde BAJA",
  timezone: "America/Caracas",
  recipientDefaultTimezone: "Europe/Madrid",
}

describe("validateSendLimits", () => {
  it("acepta los valores por defecto", () => {
    expect(validateSendLimits(ok)).toEqual({})
  })
  it("rechaza límites fuera de rango, línea vacía y zonas desconocidas", () => {
    const e = validateSendLimits({ ...ok, perDay: "0", domainCooldownDays: "61", unsubscribeLine: " ", timezone: "Marte/Olimpo", recipientDefaultTimezone: "x" })
    expect(Object.keys(e).sort()).toEqual(["domainCooldownDays", "perDay", "recipientDefaultTimezone", "timezone", "unsubscribeLine"])
  })
  it("0 días entre contactos es válido, un decimal no", () => {
    expect(validateSendLimits({ ...ok, domainCooldownDays: "0" })).toEqual({})
    expect(validateSendLimits({ ...ok, perDay: "2.5" }).perDay).toBeDefined()
  })
})

describe("formato de la cola", () => {
  it("«En cola · sale el …» usa la zona indicada", () => {
    const label = queuedLabel("2026-12-07T08:00:00.000Z", "Europe/Madrid")
    expect(label).toMatch(/^En cola · sale el /)
    expect(label).toContain("09:00")
  })
  it("una zona inválida no rompe", () => {
    expect(formatSendTime("2026-12-07T08:00:00.000Z", "nope")).toContain("09:00")
  })
  it("traduce motivos conocidos y deja pasar los desconocidos", () => {
    expect(queueReasonText("rate_limited_daily")).toContain("límite diario")
    expect(queueReasonText("cancelled_by_person")).toBe("cancelado por ti")
    expect(queueReasonText("algo_raro")).toBe("algo raro")
  })
})

describe("pendingAttemptId", () => {
  const ev = (over: Record<string, unknown>) => ({ id: "e", draftId: "d", approvalId: null, type: "SEND_ATTEMPT", providerMessageId: null, detail: null, occurredAt: "2026-12-01T10:00:00Z", ...over }) as never
  it("devuelve el intento reservado más reciente", () => {
    expect(pendingAttemptId([ev({ id: "a1", detail: { reserved: true } }), ev({ id: "a2", detail: { reserved: true }, occurredAt: "2026-12-02T10:00:00Z" })])).toBe("a2")
  })
  it("ignora intentos resueltos, rechazados y otros tipos", () => {
    expect(pendingAttemptId([ev({ detail: { reserved: false } }), ev({ detail: { rejected: true } }), ev({ type: "SENT", detail: { reserved: true } })])).toBeNull()
  })
})

describe("fechas en la zona de la persona", () => {
  it("usa la zona indicada, no la del servidor", () => {
    expect(formatDateTime("2026-12-07T23:30:00Z", "America/Caracas")).toContain("19:30")
    expect(formatDate("2026-12-07T02:00:00Z", "America/Caracas")).toContain("6 dic")
  })
})
