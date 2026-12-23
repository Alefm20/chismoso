import { describe, expect, it } from "vitest"
import type { CompanyMapPoint } from "@/lib/api/company-types"
import { compareByRelevance, countBuckets, inBounds, pointColor, scoreBucket } from "./map-style"

const p = (over: Partial<CompanyMapPoint>) =>
  ({ id: "x", name: "N", status: "NEW", relationship: "EMPLOYER", certainty: "INSUFFICIENT_INFO", score: null, priority: 0, lat: 40, lng: -3, ...over }) as CompanyMapPoint

describe("scoreBucket", () => {
  it("agrupa por tramos y trata null como sin evaluar", () => {
    expect([null, 10, 25, 50, 75, 100].map(scoreBucket)).toEqual(["none", "veryLow", "low", "mid", "high", "high"])
  })
})

describe("pointColor / countBuckets", () => {
  it("colorea según la dimensión elegida", () => {
    expect(pointColor(p({ status: "CONTACTED" }), "status")).toBe("#16a34a")
    expect(pointColor(p({ score: 90 }), "score")).toBe("#15803d")
  })
  it("cuenta por categoría", () => {
    const counts = countBuckets([p({ status: "NEW" }), p({ status: "NEW" }), p({ status: "DISCARDED" })], "status")
    expect(counts.get("NEW")).toBe(2)
    expect(counts.get("DISCARDED")).toBe(1)
  })
})

describe("inBounds / compareByRelevance", () => {
  it("sin límites todo cuenta; con límites filtra", () => {
    const b = { minLat: 39, maxLat: 41, minLng: -4, maxLng: -2 }
    expect(inBounds({ lat: 40, lng: -3 }, null)).toBe(true)
    expect(inBounds({ lat: 40, lng: -3 }, b)).toBe(true)
    expect(inBounds({ lat: 50, lng: -3 }, b)).toBe(false)
  })
  it("ordena por encaje, sin encaje al final", () => {
    const sorted = [p({ name: "b", score: null }), p({ name: "a", score: 80 }), p({ name: "c", score: 20 })].sort(compareByRelevance)
    expect(sorted.map((x) => x.name)).toEqual(["a", "c", "b"])
  })
})
