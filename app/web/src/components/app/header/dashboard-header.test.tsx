import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import type { Permission } from "@/lib/session/permission-keys"
import { DashboardHeader } from "./dashboard-header"

vi.mock("./notifications-bell", () => ({ NotificationsBell: () => <button>Notificaciones</button> }))
vi.mock("./help-menu", () => ({ HelpMenu: () => null }))
vi.mock("./header-provider", () => ({ useHeaderSlots: () => ({ setTabsNode: () => {}, setActionNode: () => {} }) }))
vi.mock("@/components/app/access/user-menu", () => ({ UserMenu: () => null }))

const show = (permissions: Permission[]) =>
  render(
    <PermissionsProvider permissions={permissions}>
      <DashboardHeader />
    </PermissionsProvider>,
  )

describe("cabecera", () => {
  afterEach(cleanup)
  it("enseña la campana a quien puede ver los avisos", () => {
    show(["avisos.ver"])
    expect(screen.getByRole("button", { name: "Notificaciones" })).toBeDefined()
  })
  it("sin ese permiso no la pinta: preguntaría a la API cada 30 segundos para nada", () => {
    show(["tasas.ver"])
    expect(screen.queryByRole("button", { name: "Notificaciones" })).toBeNull()
  })
})
