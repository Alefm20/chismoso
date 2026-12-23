import { describe, expect, it } from "vitest"
import { parseCompanySearchParams, toApiQuery } from "./query"

describe("parseCompanySearchParams", () => {
  it("keeps only valid enum values and normalizes paging", () => {
    const parsed = parseCompanySearchParams({
      relationship: "CLIENT",
      status: "BOGUS",
      sort: "name",
      page: "3",
      pageSize: "500",
      q: "  acme ",
      technologies: "React, TypeScript,",
    })
    expect(parsed).toEqual({
      relationship: "CLIENT",
      sort: "name",
      page: 3,
      pageSize: 100,
      q: "acme",
      technologies: ["React", "TypeScript"],
    })
  })

  it("defaults page to 1 and ignores garbage numbers", () => {
    expect(parseCompanySearchParams({ page: "abc" })).toEqual({ page: 1 })
  })

  it("serializes to the API query with technologies as csv", () => {
    const query = toApiQuery(
      parseCompanySearchParams({ country: "España", technologies: ["Go", "Rust"], page: "2" }),
    )
    expect(query).toEqual({ country: "España", technologies: "Go,Rust", page: 2, pageSize: 25 })
  })

  it("keeps a valid classification and the metroArea zone", () => {
    expect(
      parseCompanySearchParams({ classification: "Prioritario", metroArea: " CDMX " }),
    ).toEqual({ classification: "Prioritario", metroArea: "CDMX", page: 1 })
    expect(parseCompanySearchParams({ classification: "Top" })).toEqual({ page: 1 })
  })
})
