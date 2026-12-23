import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import type { AppNotification } from "@/lib/api/autonomy-types"
import * as actions from "@/server-actions/notifications"
import { NotificationsBell } from "./notifications-bell"

const push = vi.fn()
vi.mock("next/navigation", () => ({
  usePathname: () => "/",
  useRouter: () => ({ push, refresh: vi.fn() }),
}))

const toastError = vi.fn()
vi.mock("sonner", () => ({ toast: { error: (...a: unknown[]) => toastError(...a), success: vi.fn() } }))

vi.mock("@/server-actions/notifications", () => ({
  getUnreadCount: vi.fn(),
  listNotifications: vi.fn(),
  markNotificationRead: vi.fn(async () => ({ error: null })),
  markAllNotificationsRead: vi.fn(async () => ({ data: { marked: 1 }, error: null })),
}))

const notif: AppNotification = {
  id: "n1",
  kind: "RUN_FAILED",
  severity: "CRITICAL",
  title: "Falló la ejecución",
  body: "El objetivo X no pudo ejecutarse",
  link: "/agent",
  entityType: null,
  entityId: null,
  dedupeKey: null,
  readAt: null,
  count: 1,
  lastAt: null,
  createdAt: new Date().toISOString(),
}

function setup(unread: number, list: AppNotification[] = []) {
  vi.mocked(actions.getUnreadCount).mockResolvedValue({ data: unread, error: null })
  vi.mocked(actions.listNotifications).mockResolvedValue({ data: list, error: null })
  render(<PermissionsProvider permissions={["ia.usar", "avisos.ver"]}><NotificationsBell /></PermissionsProvider>)
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe("NotificationsBell", () => {
  it("sin no leídas no muestra contador", async () => {
    setup(0)
    await waitFor(() => expect(actions.getUnreadCount).toHaveBeenCalled())
    expect(screen.getByRole("button", { name: "Notificaciones" })).toBeTruthy()
    expect(screen.queryByTestId("unread-badge")).toBeNull()
  })

  it("con N no leídas muestra contador y aria-label", async () => {
    setup(3)
    expect(await screen.findByRole("button", { name: "Notificaciones (3 sin leer)" })).toBeTruthy()
    expect(screen.getByTestId("unread-badge").textContent).toBe("3")
  })

  it("pulsar una notificación la marca leída y navega a su link", async () => {
    setup(1, [notif])
    fireEvent.click(await screen.findByRole("button", { name: "Notificaciones (1 sin leer)" }))
    fireEvent.click(await screen.findByText("Falló la ejecución"))
    await waitFor(() => expect(actions.markNotificationRead).toHaveBeenCalledWith("n1"))
    await waitFor(() => expect(push).toHaveBeenCalledWith("/agent"))
  })

  it("marcar todas llama a la action", async () => {
    setup(1, [notif])
    fireEvent.click(await screen.findByRole("button", { name: "Notificaciones (1 sin leer)" }))
    fireEvent.click(await screen.findByRole("button", { name: "Marcar todas como leídas" }))
    await waitFor(() => expect(actions.markAllNotificationsRead).toHaveBeenCalled())
  })

  it("si falla marcar como leída avisa y no baja el contador, pero navega", async () => {
    setup(1, [notif])
    vi.mocked(actions.markNotificationRead).mockResolvedValueOnce({ error: "API caída" })
    fireEvent.click(await screen.findByRole("button", { name: "Notificaciones (1 sin leer)" }))
    fireEvent.click(await screen.findByText("Falló la ejecución"))
    await waitFor(() => expect(push).toHaveBeenCalledWith("/agent"))
    expect(toastError).toHaveBeenCalledWith(expect.stringContaining("API caída"))
    expect(screen.getByRole("button", { name: "Notificaciones (1 sin leer)" })).toBeTruthy()
  })

  it("si falla la lista muestra un error en vez de «No hay notificaciones»", async () => {
    vi.mocked(actions.getUnreadCount).mockResolvedValue({ data: 2, error: null })
    vi.mocked(actions.listNotifications).mockResolvedValue({ data: null, error: "boom" })
    render(<NotificationsBell />)
    fireEvent.click(await screen.findByRole("button", { name: "Notificaciones (2 sin leer)" }))
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect(screen.queryByText("No hay notificaciones.")).toBeNull()
  })
})
