import { describe, expect, it, vi } from "vitest"
import { render, screen } from "@testing-library/react"
import { CompanyTargetFilters } from "./filters"

let currentParams = new URLSearchParams("q=acme&city=Madrid")

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/companies",
  useSearchParams: () => currentParams,
}))

describe("CompanyTargetFilters", () => {
  it("resyncs the text inputs when the URL changes (back/forward)", () => {
    const { rerender } = render(<CompanyTargetFilters />)
    const search = screen.getByLabelText("Buscar empresas") as HTMLInputElement
    const city = screen.getByLabelText("Ciudad") as HTMLInputElement
    expect(search.value).toBe("acme")
    expect(city.value).toBe("Madrid")

    // Navegación atrás: la URL cambia sin que el usuario teclee nada.
    currentParams = new URLSearchParams("q=globex")
    rerender(<CompanyTargetFilters />)
    expect(search.value).toBe("globex")
    expect(city.value).toBe("")
  })
})
