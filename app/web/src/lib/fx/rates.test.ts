import { describe, expect, it } from "vitest"
import { ageInDays, formatRate, isStale, parseRate } from "./rates"

describe("tasas", () => {
  it.each([
    ["420.0000", "420.00"],
    ["1234.0000", "1,234.00"],
    ["420.5000", "420.50"],
    ["1.2340", "1.2340"],
    ["0.0001", "0.0001"],
    ["12345678901234.5678", "12,345,678,901,234.5678"],
    ["0.0023809524", "0.0023809524"],
  ])("la tasa %s se enseña %s: nunca con 3 decimales, que parecerían miles", (rate, expected) => expect(formatRate(rate)).toBe(expected))

  it("al escribirla: mayor que cero, hasta 4 decimales y sin adivinar", () => {
    expect(parseRate("420,5")).toEqual({ rate: "420.5", error: null })
    expect(parseRate("1.234").error).toContain("dos maneras")
    expect(parseRate("0").error).toBe("La tasa tiene que ser mayor que cero.")
    expect(parseRate("").error).toBe("Escribe la tasa.")
    expect(parseRate("1.23456").error).toContain("4 decimales")
  })

  it("es antigua con más de 7 días", () => {
    expect(ageInDays("2026-12-16", "2026-12-23")).toBe(7)
    expect(isStale("2026-12-16", "2026-12-23")).toBe(false)
    expect(isStale("2026-12-15", "2026-12-23")).toBe(true)
    expect(ageInDays("2026-02-28", "2026-03-01")).toBe(1)
    expect(isStale("2026-12-24", "2026-12-23")).toBe(false)
  })
})
