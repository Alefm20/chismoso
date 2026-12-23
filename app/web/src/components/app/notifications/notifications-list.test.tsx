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
  id: "n", kind: "SEND_QUEUE", severity: "INFO", title: "t", body: null, link: null,
  entityType: "OutreachDraft", entityId: "d1", dedupeKey: null, readAt: null, createdAt: new Date().toISOString(),
}

afterEach(cleanup)

describe("NotificationsList", () => {
  it("los avisos de la cola llevan su icono y enlazan a la cola de envíos", () => {
    render(<NotificationsList filter="all" notifications={[{ ...base, title: "Correo en cola: sale el lunes" }]} />)
    expect(screen.getByRole("img", { name: "Cola de envíos" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Correo en cola: sale el lunes" }).getAttribute("href")).toBe("/communications#cola-de-envios")
  })

  it("la baja automática lleva a Configuración y el aviso del run a Aprobaciones pendientes", () => {
    render(
      <NotificationsList
        filter="all"
        notifications={[
          { ...base, id: "a", title: "ana@acme.com pidió no ser contactado", entityType: "MailContact" },
          { ...base, id: "b", kind: "APPROVAL_PENDING", title: "El agente preparó 2 sugerencias", entityType: "AgentRun", link: "/agent?tab=runs&run=r1" },
        ]}
      />,
    )
    expect(screen.getByRole("link", { name: /pidió no ser contactado/ }).getAttribute("href")).toBe("/settings?tab=send")
    expect(screen.getByRole("link", { name: /preparó 2 sugerencias/ }).getAttribute("href")).toBe("/agent?tab=approvals")
  })
})
