import { describe, expect, it } from "vitest"
import { acceptLabel, SUGGESTION_STATUS_LABEL, suggestionStatusHint } from "./suggestion-labels"

describe("suggestion-labels", () => {
  it("con propuesta el botón dice que ejecuta; sin ella, solo «Aceptar»", () => {
    expect(acceptLabel({ proposalId: "p1" })).toBe("Aceptar y ejecutar")
    expect(acceptLabel({})).toBe("Aceptar")
  })
  it("etiquetas de EXPIRED y FAILED", () => {
    expect(SUGGESTION_STATUS_LABEL.EXPIRED).toBe("Caducada")
    expect(SUGGESTION_STATUS_LABEL.FAILED).toBe("Falló")
    expect(suggestionStatusHint("EXPIRED")).toContain("24 h")
    expect(suggestionStatusHint("PENDING")).toBeNull()
  })
})
