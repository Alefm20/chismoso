import { readFileSync } from "node:fs"
import { join } from "node:path"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { Can, PERMISSION_KEYS, PermissionsProvider, usePermissions } from "./permissions"

afterEach(cleanup)

function CanList() {
  const { can } = usePermissions()
  return <p>{can("ia.usar") ? "agente sí" : "agente no"}</p>
}

// Permisos reales del rol Compras tal como los devuelve GET /api/me.
const COMPRAS = [
  "empresa.ver", "usuarios.ver", "roles.ver", "auditoria.ver", "catalogo.ver", "catalogo.editar", "tasas.ver", "tasas.editar",
  "competidores.ver", "competidores.editar", "contactos.ver", "ofertas.ver", "ofertas.editar", "canales.ver", "estrategias.ver",
  "ejecuciones.ver", "ia.usar",
]

describe("Can / usePermissions", () => {
  it("con los permisos reales de Compras muestra lo permitido y oculta lo no permitido", () => {
    render(
      <PermissionsProvider permissions={COMPRAS}>
        <Can permission="catalogo.editar">Editar catálogo</Can>
        <Can permission="usuarios.gestionar">Invitar</Can>
        <Can permission="roles.gestionar">Nuevo rol</Can>
      </PermissionsProvider>,
    )
    expect(screen.getByText("Editar catálogo")).toBeTruthy()
    expect(screen.queryByText("Invitar")).toBeNull()
    expect(screen.queryByText("Nuevo rol")).toBeNull()
  })

  it("pinta el fallback cuando falta el permiso e ignora claves desconocidas", () => {
    render(
      <PermissionsProvider permissions={["otra.cosa"]}>
        <Can permission="ia.usar" fallback={<span>Sin acceso</span>}>
          Agente
        </Can>
      </PermissionsProvider>,
    )
    expect(screen.getByText("Sin acceso")).toBeTruthy()
    expect(screen.queryByText("Agente")).toBeNull()
  })

  it("sin proveedor deniega por defecto", () => {
    render(<CanList />)
    expect(screen.getByText("agente no")).toBeTruthy()
  })

  it("las claves coinciden con PermissionRegistry de la API (enum de openapi.json)", () => {
    const doc = JSON.parse(readFileSync(join(__dirname, "../../../../../api/openapi.json"), "utf8"))
    const schema = doc.paths["/roles"].post.requestBody.content["application/json"].schema
    expect(schema.properties.permissions.items.enum).toEqual([...PERMISSION_KEYS])
  })
})
