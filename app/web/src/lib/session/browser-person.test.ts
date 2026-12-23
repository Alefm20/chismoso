import { afterEach, describe, expect, it } from "vitest"
import { readStoredSessionId, writeStoredSessionId } from "@/lib/api/assistant-types"
import { claimBrowser, forgetDraft, forgetPerson, isBrowserOf, readDraft, writeDraft } from "./browser-person"

afterEach(() => {
  localStorage.clear()
  sessionStorage.clear()
})

describe("lo que se recuerda en el navegador es de una sola persona", () => {
  it("la misma persona conserva su conversación y su borrador", () => {
    claimBrowser("ana")
    writeStoredSessionId(localStorage, "s1")
    writeDraft("ana", "a medias")
    claimBrowser("ana")
    expect(readStoredSessionId(localStorage)).toBe("s1")
    expect(readDraft("ana")).toBe("a medias")
  })

  it("al entrar otra, sin que la anterior haya salido, no queda nada", () => {
    claimBrowser("ana")
    writeStoredSessionId(localStorage, "s1")
    writeDraft("ana", "a medias")
    claimBrowser("luis")
    expect(readStoredSessionId(localStorage)).toBeNull()
    expect(JSON.stringify({ ...sessionStorage })).not.toContain("a medias")
    expect(isBrowserOf("ana")).toBe(false)
    expect(isBrowserOf("luis")).toBe(true)
  })

  it("lo guardado antes de saber de quién era se borra", () => {
    writeStoredSessionId(localStorage, "de-nadie")
    claimBrowser("ana")
    expect(readStoredSessionId(localStorage)).toBeNull()
  })

  it("un borrador de otra persona no se lee, y se borra al intentarlo", () => {
    writeDraft("ana", "secreto")
    expect(readDraft("luis")).toBe("")
    expect(readDraft("ana")).toBe("")
  })

  it("al enviar se olvida el borrador, salvo que ya se esté escribiendo otro", () => {
    writeDraft("ana", "uno")
    forgetDraft("uno")
    expect(readDraft("ana")).toBe("")
    writeDraft("ana", "dos")
    forgetDraft("uno")
    expect(readDraft("ana")).toBe("dos")
  })

  it("salir lo borra todo", () => {
    claimBrowser("ana")
    writeStoredSessionId(localStorage, "s1")
    writeDraft("ana", "a medias")
    forgetPerson()
    expect(localStorage).toHaveLength(0)
    expect(sessionStorage).toHaveLength(0)
  })
})
