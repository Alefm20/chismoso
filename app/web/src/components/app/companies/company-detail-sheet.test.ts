import { describe, expect, it } from "vitest"
import { formatCompanyLocation } from "./company-detail-sheet"

describe("formatCompanyLocation", () => {
  it("une dirección, ciudad y país cuando no se repiten", () => {
    expect(formatCompanyLocation({ address: "Calle 1", city: "Puebla", country: "México" })).toBe(
      "Calle 1, Puebla, México",
    )
  })
  it("no repite ciudad ni país contenidos en la dirección (sin acentos ni mayúsculas)", () => {
    expect(
      formatCompanyLocation({ address: "Av. Reforma 10, Ciudad de Mexico, MÉXICO", city: "Ciudad de México", country: "Mexico" }),
    ).toBe("Av. Reforma 10, Ciudad de Mexico, MÉXICO")
  })
  it("trata CDMX como Ciudad de México", () => {
    expect(formatCompanyLocation({ address: "Insurgentes 5, CDMX", city: "Ciudad de México", country: null })).toBe(
      "Insurgentes 5, CDMX",
    )
    expect(formatCompanyLocation({ address: "Insurgentes 5, Ciudad de México", city: "CDMX", country: null })).toBe(
      "Insurgentes 5, Ciudad de México",
    )
  })
  it("sin dirección muestra ciudad y país", () => {
    expect(formatCompanyLocation({ address: null, city: "Puebla", country: "México" })).toBe("Puebla, México")
  })
})
