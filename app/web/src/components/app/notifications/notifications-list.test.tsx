import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import type { AppNotification } from "@/lib/api/autonomy-types"

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock("@/server-actions/notifications", () => ({
  markNotificationRead: vi.fn(),
  markAllNotificationsRead: vi.fn(),
}))

const { NotificationsList } = await import("./notifications-list")

const base: AppNotification = {
  id: "n", kind: "RUN_FAILED", severity: "INFO", title: "t", body: null, link: null,
  entityType: "AgentRun", entityId: "d1", dedupeKey: null, readAt: null, createdAt: new Date().toISOString(),
}

afterEach(cleanup)

describe("NotificationsList", () => {
  it("cada aviso lleva el icono de su gravedad y el enlace de la API", () => {
    render(<NotificationsList filter="all" notifications={[{ ...base, title: "Ejecución fallida", severity: "WARNING", link: "/agent?tab=runs&run=r1" }]} />)
    expect(screen.getByRole("img", { name: "Aviso" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Ejecución fallida" }).getAttribute("href")).toBe("/agent?tab=runs&run=r1")
  })

  it("el aviso de sugerencias de un run lleva a Aprobaciones pendientes", () => {
    render(
      <NotificationsList
        filter="all"
        notifications={[{ ...base, kind: "APPROVAL_PENDING", title: "El agente preparó 2 sugerencias", link: "/agent?tab=runs&run=r1" }]}
      />,
    )
    expect(screen.getByRole("link", { name: /preparó 2 sugerencias/ }).getAttribute("href")).toBe("/agent?tab=approvals")
  })
})
