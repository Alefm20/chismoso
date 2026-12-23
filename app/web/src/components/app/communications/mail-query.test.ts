import { describe, expect, it } from "vitest"
import { mailHref, parseMailSearchParams, relativeDate } from "./mail-query"

describe("mail-query", () => {
  it("parsea y normaliza los parámetros", () => {
    expect(parseMailSearchParams({ filter: "bogus", contact: " c1 ", q: "" })).toEqual({
      contact: "c1",
      message: undefined,
      filter: "all",
      q: undefined,
    })
  })

  it("construye URLs omitiendo el filtro por defecto y vacíos", () => {
    const s = { filter: "unread" as const, contact: "c1", message: "m1", q: "a b" }
    expect(mailHref(s, { message: undefined })).toBe("/communications?contact=c1&filter=unread&q=a+b")
    expect(mailHref(s, { filter: "all", contact: undefined, message: undefined, q: undefined })).toBe(
      "/communications",
    )
  })

  it("fecha relativa", () => {
    const now = Date.parse("2026-11-20T10:00:00Z")
    expect(relativeDate("2026-11-20T09:59:50Z", now)).toBe("ahora")
    expect(relativeDate("2026-11-19T10:00:00Z", now)).toBe("ayer")
  })
})
