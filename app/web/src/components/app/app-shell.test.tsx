import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, expect, it, vi } from "vitest"
import { SessionProvider, type Me } from "@/lib/session/session-provider"

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock("@/components/app/app-sidebar", () => ({ AppSidebar: () => null }))
vi.mock("@/components/app/header/dashboard-header", () => ({ DashboardHeader: () => null }))
vi.mock("@/components/app/header/header-provider", () => ({ HeaderProvider: ({ children }: { children: React.ReactNode }) => children }))
vi.mock("@/components/app/dashboard-chrome", () => ({ DashboardChrome: ({ assistant }: { assistant: React.ReactNode }) => assistant }))
vi.mock("@/components/assistant/shells/assistant-host", () => ({ AssistantHost: () => <p>asistente</p> }))
vi.mock("@/components/assistant/state/assistant-provider", () => ({
  AssistantProvider: ({ userId, children }: { userId: string; children: React.ReactNode }) => <div data-testid="de" data-user={userId}>{children}</div>,
}))
const { AppShell } = await import("./app-shell")

const me = (permissions: string[]): Me => ({ user: { id: "ana", email: "ana@example.com", name: "Ana" }, tenants: [], activeTenantId: "t", role: null, permissions }) as Me
const show = (permissions: string[]) => render(<SessionProvider me={me(permissions)}><AppShell>x</AppShell></SessionProvider>)
afterEach(() => {
  cleanup()
  localStorage.clear()
})

it("sin ia.usar no se monta el asistente", () => {
  show(["tasas.ver"])
  expect(screen.queryByText("asistente")).toBeNull()
  expect(screen.queryByTestId("de")).toBeNull()
})

it("con ia.usar sí, y sabe de quién es; el navegador queda a su nombre", () => {
  show(["ia.usar"])
  expect(screen.getByText("asistente")).toBeTruthy()
  expect(screen.getByTestId("de").dataset.user).toBe("ana")
  expect(localStorage.getItem("chismoso.persona")).toBe("ana")
})
