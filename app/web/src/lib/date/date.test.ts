import { describe, expect, it } from "vitest"
import {
  addDays, addPeriod, compareDay, formatDate, formatZonedDateTime, formatDayLabel, formatPeriodLabel,
  formatTime, isDayKey, isSameDay, isoToLocalInput, monthGrid, startOfWeek, todayKey, toZonedParts,
  weekdayShortNames, weekDays, yearGrid, zonedDayKey, zonedRangeForDay, zonedToIso, isIanaZone,
} from "@/lib/date"

const hours = ([a, b]: [string, string]) => (Date.parse(b) - Date.parse(a)) / 36e5

describe("zoned", () => {
  it("funciones movidas siguen funcionando", () => {
    expect(zonedToIso("2026-12-10T10:00", "Europe/Madrid")).toBe("2026-12-10T09:00:00.000Z")
    expect(isoToLocalInput("2026-12-10T09:00:00.000Z", "Europe/Madrid")).toBe("2026-12-10T10:00")
    expect(isIanaZone("Mars/Base")).toBe(false)
  })
  it("toZonedParts con weekday 1=lunes..7", () => {
    expect(toZonedParts("2026-12-03T09:00:00.000Z", "Europe/Madrid")).toEqual({
      year: 2026, month: 12, day: 3, hour: 10, minute: 0, weekday: 4,
    })
    expect(toZonedParts(new Date("2026-12-06T12:00:00Z"), "Europe/Madrid").weekday).toBe(7)
    expect(toZonedParts("2026-12-07T00:00:00Z", "UTC").weekday).toBe(1)
  })
  it("23:30 UTC cae en día distinto según zona", () => {
    const iso = "2026-12-10T23:30:00.000Z"
    expect(zonedDayKey(iso, "UTC")).toBe("2026-12-10")
    expect(zonedDayKey(iso, "Europe/Madrid")).toBe("2026-12-11")
    expect(zonedDayKey(iso, "America/Caracas")).toBe("2026-12-10")
  })
  it("Caracas UTC-4", () => {
    expect(toZonedParts("2026-12-10T03:00:00Z", "America/Caracas").day).toBe(9)
  })
})

describe("grid", () => {
  it("todayKey por zona", () => {
    const now = new Date("2026-12-10T23:30:00Z")
    expect(todayKey("Europe/Madrid", now)).toBe("2026-12-11")
    expect(todayKey("America/Caracas", now)).toBe("2026-12-10")
  })
  it("addDays y fin de año", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01")
    expect(addDays("2027-01-01", -1)).toBe("2026-12-31")
  })
  it("addPeriod recorta fin de mes", () => {
    expect(addPeriod("2026-01-31", "month", 1)).toBe("2026-02-28")
    expect(addPeriod("2028-01-31", "month", 1)).toBe("2028-02-29")
    expect(addPeriod("2026-12-15", "month", 1)).toBe("2027-01-15")
    expect(addPeriod("2026-03-31", "month", -1)).toBe("2026-02-28")
    expect(addPeriod("2026-12-03", "week", 1)).toBe("2026-12-10")
    expect(addPeriod("2028-02-29", "year", 1)).toBe("2029-02-28")
  })
  it("semana desde lunes, cruzando año", () => {
    expect(startOfWeek("2026-12-03")).toBe("2026-11-30")
    expect(startOfWeek("2026-12-06")).toBe("2026-11-30")
    expect(weekDays("2026-12-31")).toEqual([
      "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03",
    ])
  })
  it("monthGrid 42 días: mes que empieza en lunes (jun 2026) y en domingo (feb 2026)", () => {
    const jun = monthGrid("2026-06-17")
    expect(jun).toHaveLength(42)
    expect(jun[0].key).toBe("2026-06-01")
    expect(jun[0].inMonth).toBe(true)
    expect(jun[30].inMonth).toBe(false)
    const feb = monthGrid("2026-02-10")
    expect(feb).toHaveLength(42)
    expect(feb[0].key).toBe("2026-01-26")
    expect(feb[0].inMonth).toBe(false)
    expect(feb[6].key).toBe("2026-02-01")
    expect(feb[6].inMonth).toBe(true)
    expect(feb.filter((d) => d.inMonth)).toHaveLength(28)
  })
  it("yearGrid 12 meses", () => {
    const y = yearGrid(2026)
    expect(y).toHaveLength(12)
    expect(y[0].month).toBe(1)
    expect(y[11].days).toHaveLength(42)
    expect(y[11].days.find((d) => d.inMonth)?.key).toBe("2026-12-01")
  })
  it("isSameDay y compareDay", () => {
    expect(isSameDay("2026-12-01", "2026-12-01")).toBe(true)
    expect(compareDay("2026-12-01", "2026-12-02")).toBeLessThan(0)
    expect(compareDay("2027-01-01", "2026-12-31")).toBeGreaterThan(0)
    expect(compareDay("2026-12-01", "2026-12-01")).toBe(0)
  })
  it("zonedRangeForDay respeta DST", () => {
    expect(hours(zonedRangeForDay("2026-03-29", "Europe/Madrid"))).toBe(23)
    expect(hours(zonedRangeForDay("2026-10-25", "Europe/Madrid"))).toBe(25)
    expect(hours(zonedRangeForDay("2026-12-10", "Europe/Madrid"))).toBe(24)
    expect(zonedRangeForDay("2026-12-10", "America/Caracas")).toEqual([
      "2026-12-10T04:00:00.000Z", "2026-12-11T04:00:00.000Z",
    ])
  })
  it("independiente de process.env.TZ", () => {
    const prev = process.env.TZ
    try {
      process.env.TZ = "Pacific/Auckland"
      expect(addPeriod("2026-01-31", "month", 1)).toBe("2026-02-28")
      expect(startOfWeek("2026-12-03")).toBe("2026-11-30")
      expect(monthGrid("2026-03-10")).toHaveLength(42)
      expect(toZonedParts("2026-12-10T23:30:00Z", "Europe/Madrid").day).toBe(11)
      expect(hours(zonedRangeForDay("2026-03-29", "Europe/Madrid"))).toBe(23)
      expect(formatTime("2026-12-03T09:05:00Z", "Europe/Madrid")).toBe("10:05")
      expect(formatPeriodLabel("week", "2026-12-03")).toBe("30 nov – 6 dic 2026")
      // V8 puede cachear la zona del proceso: la suite también se ejecuta con
      // `TZ=Pacific/Auckland npx vitest run src/lib/date src/hooks` como garantía real.
    } finally {
      if (prev === undefined) delete process.env.TZ
      else process.env.TZ = prev
    }
  })
})

describe("format", () => {
  const iso = "2026-12-03T09:05:00.000Z"
  it("fecha/hora con zona explícita", () => {
    expect(formatTime(iso, "Europe/Madrid")).toBe("10:05")
    expect(formatTime(iso, "America/Caracas")).toBe("05:05")
    expect(formatDate(iso, "Europe/Madrid")).toMatch(/3 dic 2026/)
    expect(formatZonedDateTime(iso, "Europe/Madrid")).toMatch(/3 dic 2026.*10:05/)
  })
  it("formatPeriodLabel", () => {
    expect(formatPeriodLabel("month", "2026-12-15")).toBe("Diciembre 2026")
    expect(formatPeriodLabel("week", "2026-12-03")).toBe("30 nov – 6 dic 2026")
    expect(formatPeriodLabel("week", "2026-12-08")).toBe("7 – 13 dic 2026")
    expect(formatPeriodLabel("week", "2026-12-31")).toBe("28 dic 2026 – 3 ene 2027")
    expect(formatPeriodLabel("year", "2026-12-15")).toBe("2026")
  })
  it("formatDayLabel y weekdayShortNames", () => {
    expect(formatDayLabel("2026-12-03")).toBe("jueves, 3 de diciembre de 2026")
    expect(weekdayShortNames()).toEqual(["lun", "mar", "mié", "jue", "vie", "sáb", "dom"])
  })
})

describe("revisión B5b-S1", () => {
  it("zonedRangeForDay con medianoche inexistente (Santiago)", () => {
    const [a, b] = zonedRangeForDay("2026-09-06", "America/Santiago")
    expect(a).toBe("2026-09-06T04:00:00.000Z")
    expect(zonedDayKey(a, "America/Santiago")).toBe("2026-09-06")
    expect(zonedDayKey(new Date(Date.parse(a) - 1), "America/Santiago")).toBe("2026-09-05")
    expect(hours([a, b])).toBe(23)
    expect(hours(zonedRangeForDay("2026-04-04", "America/Santiago"))).toBe(25)
  })
  it("offsets no enteros", () => {
    expect(zonedRangeForDay("2026-12-10", "Asia/Kolkata")).toEqual([
      "2026-12-09T18:30:00.000Z", "2026-12-10T18:30:00.000Z",
    ])
    expect(hours(zonedRangeForDay("2026-04-05", "Australia/Adelaide"))).toBe(25)
  })
  it("zonedToIso hora inexistente y duplicada: ambas 01:30Z (criterio actual)", () => {
    expect(zonedToIso("2026-03-29T02:30", "Europe/Madrid")).toBe("2026-03-29T01:30:00.000Z")
    expect(zonedToIso("2026-10-25T02:30", "Europe/Madrid")).toBe("2026-10-25T01:30:00.000Z")
  })
  it("DayKey inválida", () => {
    expect(isDayKey("2026-12-03")).toBe(true)
    for (const k of ["2026-13-45", "2026-02-30", "0000-01-31", "-001-01-01", "x"]) {
      expect(isDayKey(k)).toBe(false)
      expect(() => addDays(k, 1)).toThrow(RangeError)
    }
    expect(() => monthGrid("2026-02-30")).toThrow(RangeError)
    expect(() => formatDayLabel("2026-13-45")).toThrow(RangeError)
    expect(() => compareDay("0000-01-31", "2026-01-01")).toThrow(RangeError)
  })
  it("fuera de 0001..9999 lanza RangeError", () => {
    expect(() => addDays("9999-12-31", 1)).toThrow(RangeError)
    expect(() => addDays("0001-01-01", -1)).toThrow(RangeError)
    expect(() => addPeriod("9999-06-01", "year", 1)).toThrow(RangeError)
  })
  it("ISO inválido -> cadena vacía", () => {
    expect(formatDate("nope", "UTC")).toBe("")
    expect(formatTime("nope", "UTC")).toBe("")
    expect(formatZonedDateTime("nope", "UTC")).toBe("")
  })
})
