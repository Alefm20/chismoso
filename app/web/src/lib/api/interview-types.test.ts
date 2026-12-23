import { describe, expect, it } from "vitest"
import {
  formatInterviewTimes,
  isHttpUrl,
  interviewWarnings,
  isoToLocalInput,
  validateInterviewForm,
  zonedToIso,
  type InterviewFormValues,
} from "./interview-types"

const valid: InterviewFormValues = {
  applicationId: "11111111-1111-4111-8111-111111111111",
  type: "VIDEO",
  startLocal: "2026-12-10T10:00",
  timeZone: "Europe/Madrid",
  durationMin: "60",
  meetingUrl: "https://meet.example.com/x",
  address: "",
  interviewerName: "",
  interviewerRole: "",
  interviewerEmail: "",
  round: "",
  notes: "",
}

describe("zonedToIso / isoToLocalInput", () => {
  it("convierte la hora de pared de una zona a UTC (invierno y verano)", () => {
    expect(zonedToIso("2026-12-10T10:00", "Europe/Madrid")).toBe("2026-12-10T09:00:00.000Z")
    expect(zonedToIso("2026-07-10T10:00", "Europe/Madrid")).toBe("2026-07-10T08:00:00.000Z")
    expect(zonedToIso("2026-12-10T10:00", "America/Caracas")).toBe("2026-12-10T14:00:00.000Z")
  })
  it("es la inversa de isoToLocalInput", () => {
    expect(isoToLocalInput("2026-12-10T09:00:00.000Z", "Europe/Madrid")).toBe("2026-12-10T10:00")
  })
  it("devuelve null con entrada inválida", () => {
    expect(zonedToIso("nope", "Europe/Madrid")).toBeNull()
    expect(zonedToIso("2026-12-10T10:00", "Mars/Base")).toBeNull()
  })
})

describe("validateInterviewForm", () => {
  it("acepta un formulario válido", () => {
    expect(validateInterviewForm(valid, { requireApplication: true })).toEqual({})
  })
  it("exige candidatura, fecha, zona IANA y duración 5–720", () => {
    const e = validateInterviewForm(
      { ...valid, applicationId: "", startLocal: "", timeZone: "Mars/Base", durationMin: "3" },
      { requireApplication: true },
    )
    expect(Object.keys(e).sort()).toEqual(["applicationId", "durationMin", "startLocal", "timeZone"])
    expect(validateInterviewForm({ ...valid, durationMin: "721" }, { requireApplication: true }).durationMin).toBeDefined()
    expect(validateInterviewForm({ ...valid, durationMin: "60.5" }, { requireApplication: true }).durationMin).toBeDefined()
  })
  it("valida enlace, email y longitudes como la API", () => {
    const e = validateInterviewForm(
      { ...valid, meetingUrl: "no-url", interviewerEmail: "x", notes: "a".repeat(5001), round: "a".repeat(201) },
      { requireApplication: true },
    )
    expect(Object.keys(e).sort()).toEqual(["interviewerEmail", "meetingUrl", "notes", "round"])
  })
})

describe("interviewWarnings", () => {
  it("avisa de enlace o dirección ausentes según el tipo", () => {
    expect(interviewWarnings({ type: "VIDEO", meetingUrl: null, address: null })).toEqual(["MISSING_MEETING_URL"])
    expect(interviewWarnings({ type: "ONSITE", meetingUrl: null, address: "" })).toEqual(["MISSING_ADDRESS"])
    expect(interviewWarnings({ type: "PHONE", meetingUrl: null, address: null })).toEqual([])
  })
})

describe("formatInterviewTimes", () => {
  it("muestra solo la zona de la persona si coincide con la de la entrevista", () => {
    const r = formatInterviewTimes("2026-12-10T09:00:00.000Z", "Europe/Madrid", "Europe/Madrid")
    expect(r.other).toBeNull()
  })
  it("muestra también la zona de la entrevista si difiere", () => {
    const r = formatInterviewTimes("2026-12-10T09:00:00.000Z", "Europe/Madrid", "America/Caracas")
    expect(r.person).toContain("10:00")
    expect(r.other).toContain("America/Caracas")
    expect(r.other).toContain("5:00")
  })
})

describe("isHttpUrl", () => {
  it("solo acepta http y https", () => {
    expect(isHttpUrl("https://meet.example.com/x")).toBe(true)
    expect(isHttpUrl("http://a.io")).toBe(true)
    expect(isHttpUrl("javascript:alert(1)")).toBe(false)
    expect(isHttpUrl("ftp://a.io")).toBe(false)
    expect(isHttpUrl("nope")).toBe(false)
  })
  it("el formulario rechaza javascript:", () => {
    const e = validateInterviewForm({ ...valid, meetingUrl: "javascript:alert(1)" }, { requireApplication: true })
    expect(e.meetingUrl).toBeDefined()
  })
})
