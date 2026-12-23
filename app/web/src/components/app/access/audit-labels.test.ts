import { describe, expect, it } from "vitest"
import { changesOf } from "./audit-labels"

describe("cambios de la auditoría", () => {
  it("solo lo que cambió, con el dato de antes y el de después", () => {
    expect(changesOf({ name: "A", status: "ACTIVO", permissions: ["x"] }, { name: "A", status: "DESACTIVADO", permissions: [] })).toEqual([
      { key: "status", label: "Cuenta", before: "ACTIVO", after: "DESACTIVADO" },
      { key: "permissions", label: "Permisos", before: "x", after: "Ninguno" },
    ])
  })
  it("algo nuevo no tiene antes; sin datos no hay cambios", () => {
    expect(changesOf(null, { name: "B" })).toEqual([{ key: "name", label: "Nombre", before: "—", after: "B" }])
    expect(changesOf(null, null)).toEqual([])
    expect(changesOf("texto", ["lista"])).toEqual([])
  })
})
