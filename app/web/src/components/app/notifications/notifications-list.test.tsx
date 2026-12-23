import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import type { AppNotification } from "@/lib/api/autonomy-types"

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/server-actions/notifications", () => ({
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}))

const { NotificationsList } = await import("./notifications-list")
const { markNotificationRead } = await import("@/server-actions/notifications")
const show = (notifications: AppNotification[], permissions = ["ia.usar"]) =>
  render(<PermissionsProvider permissions={permissions}><NotificationsList filter="all" notifications={notifications} /></PermissionsProvider>)

const base: AppNotification = {
  id: "n", kind: "RUN_FAILED", severity: "INFO", title: "t", body: null, link: null,
  entityType: "AgentRun", entityId: "d1", dedupeKey: null, readAt: null, count: 1, lastAt: null, createdAt: new Date().toISOString(),
}

afterEach(cleanup)

describe("NotificationsList", () => {
  it("cada aviso lleva el icono de su gravedad y el enlace de la API", () => {
    show([{ ...base, title: "Ejecución fallida", severity: "WARNING", link: "/agent?tab=runs&run=r1" }])
    expect(screen.getByRole("img", { name: "Aviso" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Ejecución fallida" }).getAttribute("href")).toBe("/agent?tab=runs&run=r1")
  })

  it("el aviso de sugerencias de un run lleva a Aprobaciones pendientes", () => {
    show([{ ...base, kind: "APPROVAL_PENDING", title: "El agente preparó 2 sugerencias", link: "/agent?tab=runs&run=r1" }])
    expect(screen.getByRole("link", { name: /preparó 2 sugerencias/ }).getAttribute("href")).toBe("/agent?tab=approvals")
  })

  it("abrir un aviso lo marca como leído", async () => {
    vi.mocked(markNotificationRead).mockResolvedValue({ error: null })
    show([{ ...base, title: "Falló", link: "/agent" }])
    fireEvent.click(screen.getByRole("link", { name: "Falló" }))
    await waitFor(() => expect(markNotificationRead).toHaveBeenCalledWith("n"))
  })

  it("un cambio de precio dice cuántas veces y solo enlaza si puede abrir el producto", () => {
    const price: AppNotification = { ...base, kind: "PRICE_CHANGED", title: "Cambió el precio", link: "/products/p1", count: 2, lastAt: base.createdAt }
    show([price], ["ofertas.ver"])
    expect(screen.queryByRole("link", { name: "Cambió el precio" })).toBeNull()
    expect(screen.getByText(/Cambio de precio · 2 veces, la última ahora mismo/)).toBeTruthy()
    cleanup()
    show([price], ["catalogo.ver"])
    expect(screen.getByRole("link", { name: "Cambió el precio" }).getAttribute("href")).toBe("/products/p1")
  })
})
