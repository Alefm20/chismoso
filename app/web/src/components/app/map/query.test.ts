import { describe, expect, it } from "vitest"
import {
  EMPTY_MAP_SEARCH,
  filterChips,
  mapHrefFromCompanies,
  parseMapSearchParams,
  parseMapUi,
  searchToParams,
  tableHrefFromMap,
} from "./query"

describe("parseMapSearchParams", () => {
  it("acepta CSV y parámetros repetidos y descarta valores inválidos", () => {
    const s = parseMapSearchParams({
      status: "NEW,NOPE,CONTACTED",
      relationship: ["CLIENT", "BOTH"],
      technologies: "react, php",
      scoreMin: "60",
      hasSignals: "true",
      city: "  Valencia ",
    })
    expect(s.status).toEqual(["NEW", "CONTACTED"])
    expect(s.relationship).toEqual(["CLIENT", "BOTH"])
    expect(s.technologies).toEqual(["react", "php"])
    expect(s.scoreMin).toBe(60)
    expect(s.hasSignals).toBe(true)
    expect(s.hasContacts).toBeUndefined()
    expect(s.city).toBe("Valencia")
  })

  it("ignora scoreMin no numérico o fuera de rango", () => {
    expect(parseMapSearchParams({ scoreMin: "abc" }).scoreMin).toBeUndefined()
    expect(parseMapSearchParams({ scoreMin: "-5" }).scoreMin).toBeUndefined()
    expect(parseMapSearchParams({ scoreMin: "500" }).scoreMin).toBe(100)
  })
})

describe("searchToParams", () => {
  it("ida y vuelta: parsear lo serializado devuelve los mismos criterios", () => {
    const s = parseMapSearchParams({ status: "NEW,CONTACTED", q: "acme", scoreMin: "40", hasContacts: "true" })
    const back = parseMapSearchParams(Object.fromEntries(searchToParams(s)))
    expect(back).toEqual(s)
  })

  it("no emite parámetros para criterios vacíos", () => {
    expect(searchToParams(EMPTY_MAP_SEARCH).toString()).toBe("")
  })
})

describe("filterChips", () => {
  it("genera un chip por valor y cada chip lo quita sin tocar el resto", () => {
    const s = parseMapSearchParams({ status: "NEW,CONTACTED", q: "acme" })
    const chips = filterChips(s)
    expect(chips.map((c) => c.id)).toEqual(["status:NEW", "status:CONTACTED", "q"])
    expect(chips[0].remove(s).status).toEqual(["CONTACTED"])
    expect(chips[2].remove(s).q).toBeUndefined()
  })
})

describe("parseMapUi", () => {
  it("usa estado por defecto y descarta colorBy desconocido", () => {
    expect(parseMapUi({}).colorBy).toBe("status")
    expect(parseMapUi({ colorBy: "score" }).colorBy).toBe("score")
    expect(parseMapUi({ colorBy: "x" }).colorBy).toBe("status")
  })
})

describe("enlaces entre tabla y mapa", () => {
  it("conservan los filtros compartidos", () => {
    expect(mapHrefFromCompanies({ city: "Madrid", status: "NEW", page: "3" })).toBe("/map?city=Madrid&status=NEW")
    expect(mapHrefFromCompanies({})).toBe("/map")
    expect(tableHrefFromMap(parseMapSearchParams({ status: "NEW,CONTACTED", city: "Madrid" }))).toBe(
      "/companies?status=NEW&city=Madrid",
    )
  })
})
