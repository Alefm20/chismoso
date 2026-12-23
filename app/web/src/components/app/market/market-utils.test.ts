import { describe, expect, it } from "vitest"
import type { OfferDetail, OfferUpdated } from "@/lib/api/market-types"
import { appliedRate, CONFIDENCE_LEVEL, conditionKind, cubaDay, effectiveRate, excludedReasons, historyChart, priceText, priceUpdateText, splitList, unitText } from "./market-utils"

const plain = (s: string) => s.replace(/\u00a0/g, " ")
const point = (date: string, amount: string, currency: string, amountUsd: string | null): OfferDetail["history"][number] => ({ date, amount, currency, amountUsd, rate: null, rateDate: null, rateSeries: null, usdMissing: amountUsd === null })

describe("market-utils", () => {
  it("confianza de la API → nivel de la insignia", () => {
    expect(CONFIDENCE_LEVEL).toEqual({ CONFIRMADO: "confirmed", RUMOR: "rumor", DUDOSO: "doubtful" })
  })

  it("importes como texto, siempre con su moneda", () => {
    expect(priceText(null, "USD")).toBe("Sin precio")
    expect(plain(priceText("1200.0000", "CUP"))).toBe("1,200.00 CUP")
    expect(plain(priceText("0.0350", "USD"))).toBe("0.0350 USD")
    expect(unitText("0.236364", "USD/W")).toBe("0.2364 USD/W")
    expect(unitText("0.000350", "USD/página")).toBe("0.00035 USD/página")
    expect(unitText(null, "USD/W")).toBeNull()
  })

  it("el día es el de Cuba, no el del navegador ni el de UTC", () => {
    expect(cubaDay("2026-12-24T03:30:00.000Z")).toBe("2026-12-23")
    expect(cubaDay("2026-12-23T17:00:00.000Z")).toBe("2026-12-23")
  })

  it.each([
    ["Nuevo", "new"], ["NUEVA en caja", "new"], ["Sellado", "new"],
    ["Usado", "used"], ["de segunda mano", "used"], ["Seminuevo", "used"], ["Como nuevo", "used"], ["Reacondicionado", "used"], ["Nuevo, poco usado", "used"],
    ["En caja", null], [null, null],
  ] as const)("estado «%s» → %s", (text, kind) => expect(conditionKind(text)).toBe(kind))

  it("dice cuántas ofertas quedaron fuera y por qué", () => {
    const none = { requests: 0, unavailable: 0, withoutPrice: 0, withoutUsd: 0, dubious: 0 }
    expect(excludedReasons(none)).toEqual({ total: 0, reasons: [] })
    const { total, reasons } = excludedReasons({ requests: 1, unavailable: 2, withoutPrice: 0, withoutUsd: 1, dubious: 3 })
    expect(total).toBe(7)
    expect(reasons).toEqual(["3 dudosas", "2 agotadas o retiradas", "1 sin tasa para pasarla a USD", "1 solicitud de compra"])
  })

  it("la tasa del historial se lee en el sentido en que se dice: cuántos CUP vale 1 USD", () => {
    expect(appliedRate("CUP", "0.0023809524")).toEqual({ from: "USD", to: "CUP", rate: "420.0000" })
    expect(appliedRate("CUP", "0.0023802529")).toEqual({ from: "USD", to: "CUP", rate: "420.1234" })
    expect(appliedRate("EUR", "1.1000000000")).toEqual({ from: "EUR", to: "USD", rate: "1.1000000000" })
  })

  it("en una lista la tasa sale del precio y su equivalente, y dice si es aproximada", () => {
    expect(effectiveRate("33300.0000", "CUP", "79.2857")).toEqual({ from: "USD", to: "CUP", rate: "420.00", approx: false })
    expect(effectiveRate("100.0000", "EUR", "110.0000")).toEqual({ from: "EUR", to: "USD", rate: "1.10", approx: false })
    // 1000 / 2.381 da 419.99: con tan pocas cifras solo se puede decir «unos 420».
    expect(effectiveRate("1000.0000", "CUP", "2.3810")).toEqual({ from: "USD", to: "CUP", rate: "420", approx: true })
    expect(effectiveRate("1.0000", "CUP", "0.0024")).toBeNull()
  })

  it("la gráfica va en la moneda del precio; si cambió de moneda, en USD y dice qué falta", () => {
    expect(historyChart([point("2026-12-01", "100", "CUP", null), point("2026-12-05", "120", "CUP", "0.3")])).toEqual({ currency: "CUP", omitted: 0, points: [{ date: "2026-12-01", price: "100" }, { date: "2026-12-05", price: "120" }] })
    expect(historyChart([point("2026-12-01", "100", "CUP", null), point("2026-12-05", "420", "CUP", "1.0000"), point("2026-12-06", "2", "USD", "2.0000")])).toEqual({
      currency: "USD", omitted: 1, points: [{ date: "2026-12-05", price: "1.0000" }, { date: "2026-12-06", price: "2.0000" }],
    })
  })

  it("después de corregir dice si cambió el precio vigente", () => {
    const after = (priceUpdate: OfferUpdated["priceUpdate"]) => ({ price: "120.0000", currency: "USD", lastSeenAt: "2026-12-20T17:00:00.000Z", priceUpdate }) as OfferUpdated
    const say = (u: OfferUpdated["priceUpdate"]) => plain(priceUpdateText(after(u), "2026-12-01")!)
    expect(say({ late: false, currentChanged: true })).toBe("El precio vigente ha cambiado: ahora es 120.00 USD.")
    expect(say({ late: true, currentChanged: false })).toBe("El precio vigente no ha cambiado: sigue siendo 120.00 USD, visto el 20 dic 2026. El que has puesto es de una fecha anterior (1 dic 2026) y queda en el historial.")
    expect(say({ late: false, currentChanged: false })).toBe("El precio vigente no ha cambiado: ya era 120.00 USD.")
    expect(priceUpdateText(after(null), "2026-12-01")).toBeNull()
  })

  it("listas separadas por comas, sin vacíos ni repetidos", () => expect(splitList(" Revolico, tienda,, Revolico ")).toEqual(["Revolico", "tienda"]))
})
