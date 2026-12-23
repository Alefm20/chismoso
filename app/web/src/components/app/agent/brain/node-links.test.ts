import { existsSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import type { NavItem } from "@/components/app/nav/nav.config"
import type { Permission } from "@/lib/session/permission-keys"
import { ID_A, summary } from "./fixtures.test-data"
import { nodeLink, SCREENS } from "./node-links"

const ref = (refEntityType: string | null, refEntityId: string | null = ID_A) => summary({ refEntityType, refEntityId })
const all = () => true
const only = (...keys: Permission[]) => (p: Permission) => keys.includes(p)
const nav = (href: string, ready: boolean) => [{ href, ready, permission: "competidores.ver" }] as NavItem[]

describe("nodeLink", () => {
  it("lleva un producto a su ficha, si se tiene el permiso", () => {
    expect(nodeLink(ref("TenantProduct"), all)).toEqual({ href: `/products/${ID_A}`, label: "Ver el producto" })
    expect(nodeLink(ref("TenantProduct"), only("ia.usar"))).toBeNull()
  })
  it("una competencia enlaza solo cuando su pantalla está hecha y se puede ver", () => {
    const node = ref("Competitor")
    expect(nodeLink(node, all, nav("/competitors", false))).toBeNull()
    expect(nodeLink(node, all, nav("/competitors", true))?.href).toBe(`/competitors/${ID_A}`)
    expect(nodeLink(node, only("ofertas.ver"), nav("/competitors", true))).toBeNull()
    expect(nodeLink(node, all, [])).toBeNull()
  })
  it("los planes, a su pestaña", () => {
    expect(nodeLink(ref("AgentPlan"), only("ia.usar"))?.href).toBe("/agent?tab=planes")
  })
  it("sin referencia, con una desconocida o con un identificador raro no hay enlace", () => {
    for (const node of [ref(null), ref("TenantProduct", null), ref("CosaNueva"), ref("constructor"), ref("TenantProduct", "../settings")]) {
      expect(nodeLink(node, all)).toBeNull()
    }
  })
  // Si una pantalla pasa a `ready` sin la ruta a la que se enlaza, falla aquí.
  it.each(Object.keys(SCREENS))("la página a la que lleva %s existe si está activada", (type) => {
    const link = nodeLink(ref(type), all)
    if (!link) return
    const route = link.href.split("?")[0].replace(ID_A, "[id]")
    expect(existsSync(join(__dirname, "../../../../app/(app)", route, "page.tsx")), route).toBe(true)
  })
})
