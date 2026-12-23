import { describe, expect, it } from "vitest"
import { acceptLabel, SUGGESTION_STATUS_LABEL, suggestionStatusHint } from "./suggestion-labels"

describe("suggestion-labels", () => {
  it("el botón dice qué ejecuta cuando hay propuesta", () => {
    expect(acceptLabel({ type: "create_company_target", proposalId: "p1" })).toBe("Aceptar y crear objetivo")
    expect(acceptLabel({ type: "enrich_company", proposalId: "p1" })).toBe("Aceptar y enriquecer la empresa")
    expect(acceptLabel({ type: "run_osm_search", proposalId: "p1" })).toBe("Aceptar y buscar empresas en el mapa")
    expect(acceptLabel({ type: "trigger_search", proposalId: "p1" })).toBe("Aceptar y lanzar la búsqueda")
  })
  it("sin propuesta, o tipo sin acción interna, solo «Aceptar»", () => {
    expect(acceptLabel({ type: "create_company_target" })).toBe("Aceptar")
    expect(acceptLabel({ type: "draft_outreach", proposalId: "p1" })).toBe("Aceptar")
  })
  it("etiquetas de EXPIRED y FAILED", () => {
    expect(SUGGESTION_STATUS_LABEL.EXPIRED).toBe("Caducada")
    expect(SUGGESTION_STATUS_LABEL.FAILED).toBe("Falló")
    expect(suggestionStatusHint("EXPIRED")).toContain("24 h")
    expect(suggestionStatusHint("PENDING")).toBeNull()
  })
})
