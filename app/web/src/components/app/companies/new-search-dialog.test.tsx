import { describe, expect, it, vi } from "vitest"
import { fireEvent, render, screen } from "@testing-library/react"
import { MAX_POLL_FAILURES, pollDelay, RunStatus } from "./new-search-dialog"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import type { CompanySearchRun } from "@/lib/api/company-types"

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock("@/server-actions/company-searches", () => ({
  getCompanySearchRun: vi.fn(),
  launchCompanySearch: vi.fn(),
  listCompanySearchCategories: vi.fn(),
}))

const run = {
  id: "r1",
  status: "RUNNING",
  newCount: 0,
  duplicateCount: 0,
  errors: null,
  searchDefinition: { name: "Empresas: Restaurantes en Valencia" },
} as unknown as CompanySearchRun

describe("polling de búsquedas OSM", () => {
  it("aplica backoff exponencial con tope y un límite de fallos", () => {
    expect(pollDelay(0)).toBe(2000)
    expect(pollDelay(1)).toBe(4000)
    expect(pollDelay(10)).toBe(30_000)
    expect(MAX_POLL_FAILURES).toBeGreaterThan(0)
  })

  it("tras agotar los reintentos muestra el error y un botón Reintentar", () => {
    const onRetry = vi.fn()
    render(
      <Dialog open>
        <DialogContent>
          <RunStatus run={run} onNew={vi.fn()} pollError="timeout" onRetry={onRetry} />
        </DialogContent>
      </Dialog>,
    )
    expect(screen.getByRole("alert").textContent).toMatch(/timeout/)
    fireEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    expect(onRetry).toHaveBeenCalled()
  })
})
