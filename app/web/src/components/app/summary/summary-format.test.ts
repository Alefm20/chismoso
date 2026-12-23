import { describe, expect, it } from "vitest"
import type { Summary, SummaryActivityItem } from "@/lib/api/summary-types"
import { activityHref, describeActivity, needsSetup, relativeTime, setupSteps, trendOf } from "./summary-format"

const item = (over: Partial<SummaryActivityItem>): SummaryActivityItem => ({
  id: "1",
  action: "x",
  actorType: "PERSON",
  actorId: "web",
  entityType: "Application",
  entityId: "e1",
  subject: null,
  detail: null,
  occurredAt: new Date().toISOString(),
  ...over,
})

describe("trendOf", () => {
  it("calcula el porcentaje y su dirección", () => {
    expect(trendOf({ value: 12, previous: 10 })).toEqual({ label: "+20%", direction: "up" })
    expect(trendOf({ value: 5, previous: 10 })).toEqual({ label: "-50%", direction: "down" })
    expect(trendOf({ value: 10, previous: 10 })).toEqual({ label: "0%", direction: "flat" })
  })
  it("no inventa tendencia sin periodo anterior", () => {
    expect(trendOf({ value: 7, previous: null })).toBeNull()
    expect(trendOf({ value: 3, previous: 0 })).toEqual({ label: "Nuevo", direction: "new" })
    expect(trendOf({ value: 0, previous: 0 })).toEqual({ label: "Sin cambios", direction: "flat" })
  })
})

describe("describeActivity", () => {
  it("redacta la frase con el sujeto y la etapa", () => {
    expect(describeActivity(item({ action: "application.stage_changed", subject: "Backend · Acme", detail: "INTERVIEW" }))).toBe(
      "Candidatura en entrevista: Backend · Acme",
    )
    expect(describeActivity(item({ action: "communication.sent", subject: "Acme" }))).toBe("Correo enviado a Acme")
  })
  it("tiene frase sin sujeto y muestra tal cual lo desconocido", () => {
    expect(describeActivity(item({ action: "communication.sent" }))).toBe("Correo enviado")
    expect(describeActivity(item({ action: "algo.nuevo" }))).toBe("algo.nuevo")
  })
})

describe("activityHref", () => {
  it("lleva a la pantalla donde se actúa", () => {
    expect(activityHref(item({ entityType: "Application" }))).toBe("/applications")
    expect(activityHref(item({ entityType: "CompanyTarget", entityId: "abc" }))).toBe("/map?selected=abc")
    expect(activityHref(item({ entityType: "OutreachDraft" }))).toBe("/communications")
    expect(activityHref(item({ entityType: "Desconocido" }))).toBeNull()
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

describe("setup", () => {
  const empty: Summary["setup"] = {
    hasResume: false, hasSources: false, hasOpportunities: false, hasCompanies: false, hasApplications: false, hasMailAccount: false,
  }
  it("marca los pasos hechos y detecta cuándo hace falta la guía", () => {
    expect(needsSetup(empty)).toBe(true)
    expect(needsSetup({ ...empty, hasCompanies: true })).toBe(false)
    const steps = setupSteps({ ...empty, hasResume: true })
    expect(steps.map((s) => s.done)).toEqual([true, false, false, false])
  })
})
