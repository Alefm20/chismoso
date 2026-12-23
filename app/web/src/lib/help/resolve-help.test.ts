import { describe, expect, it } from "vitest"
import type { ScreenHelp } from "./help-types"
import { resolveHelp } from "./resolve-help"

const entry = (title: string): ScreenHelp => ({ title, summary: "", sections: [] })
const dict = {
  "/": entry("Resumen"),
  "/profile": entry("Perfil"),
  "/profile/stack": entry("Stack"),
  "/agent": entry("Agente"),
}
const general = entry("General")

describe("resolveHelp", () => {
  it("coincidencia exacta, incluida la raíz", () => {
    expect(resolveHelp("/", dict, general).title).toBe("Resumen")
    expect(resolveHelp("/agent", dict, general).title).toBe("Agente")
  })

  it("subruta: gana el prefijo más largo", () => {
    expect(resolveHelp("/profile/stack", dict, general).title).toBe("Stack")
    expect(resolveHelp("/profile/stack/extra", dict, general).title).toBe("Stack")
    expect(resolveHelp("/profile/otra", dict, general).title).toBe("Perfil")
  })

  it("ignora barra final, query y hash", () => {
    expect(resolveHelp("/agent/", dict, general).title).toBe("Agente")
    expect(resolveHelp("/agent?tab=x#y", dict, general).title).toBe("Agente")
  })

  it("una ruta desconocida no cae en la raíz: usa la ayuda general", () => {
    expect(resolveHelp("/nueva", dict, general).title).toBe("General")
    expect(resolveHelp(null, dict, general).title).toBe("Resumen")
  })
})
