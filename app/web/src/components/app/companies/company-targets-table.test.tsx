import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock("@/server-actions/companies", () => ({
  getCompanyTarget: vi.fn(async () => ({ target: null, error: null })),
  updateCompanyTarget: vi.fn(async () => ({ error: null })),
}))
vi.mock("@/server-actions/company-enrichment", () => ({
  enrichCompany: vi.fn(),
  getCompanyEnrichment: vi.fn(async () => ({ data: null, error: null })),
  getLatestCompanyEnrichment: vi.fn(async () => ({ data: null, error: null })),
}))

import type { CompanyTargetListItem } from "@/lib/api/company-types"
import { getCompanyTarget } from "@/server-actions/companies"
import { tablePreferencesKey } from "@/components/ui/data-table"
import { COMPANY_COLUMN_STORAGE_KEY, COMPANY_TABLE_ID } from "./columns"
import { CompanyDetailSheet } from "./company-detail-sheet"
import { CompanyTargetsTable } from "./company-targets-table"

function target(id: string, name: string, website: string | null): CompanyTargetListItem {
  return {
    id,
    companyId: `c-${id}`,
    path: "MANUAL",
    certainty: "INSUFFICIENT_INFO",
    priority: 0,
    reason: null,
    relationship: "EMPLOYER",
    status: "NEW",
    discoveredBy: "MANUAL",
    score: 72,
    classification: null,
    scoreBreakdown: null,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    company: {
      id: `c-${id}`,
      name,
      domain: null,
      website,
      linkedinUrl: null,
      type: null,
      industry: "Software",
      size: null,
      country: "México",
      city: "Puebla",
      address: null,
      technologies: ["React", "Node"],
      description: null,
      phone: null,
      contacts: [],
      hiringSignals: [],
    },
  } as unknown as CompanyTargetListItem
}

const targets = [
  target("1", "Acme", "https://acme.test"),
  target("2", "Evil", "javascript:alert(1)"),
]

beforeEach(() => localStorage.clear())
afterEach(() => cleanup())

describe("CompanyTargetsTable", () => {
  it("muestra las columnas visibles por defecto y la columna Detalle", () => {
    render(<CompanyTargetsTable targets={targets} />)
    const headers = screen.getAllByRole("columnheader").map((th) => th.textContent ?? "")
    expect(headers.some((h) => h.includes("Nombre"))).toBe(true)
    expect(headers.some((h) => h.includes("Tecnologías"))).toBe(true)
    expect(headers.some((h) => h.includes("Detalle"))).toBe(true)
    expect(headers.some((h) => h.includes("Fecha"))).toBe(false)
  })

  it("migra la preferencia antigua de columnas visibles", () => {
    localStorage.setItem(COMPANY_COLUMN_STORAGE_KEY, JSON.stringify({ technologies: false, createdAt: true }))
    render(<CompanyTargetsTable targets={targets} />)
    const headers = screen.getAllByRole("columnheader").map((th) => th.textContent ?? "")
    expect(headers.some((h) => h.includes("Tecnologías"))).toBe(false)
    expect(headers.some((h) => h.includes("Fecha"))).toBe(true)
    expect(localStorage.getItem(tablePreferencesKey(COMPANY_TABLE_ID))).toBeNull()
  })

  it("solo enlaza webs http(s)", () => {
    render(<CompanyTargetsTable targets={targets} />)
    const acme = screen.getByRole("row", { name: /Acme/ })
    expect(within(acme).getByRole("link", { name: "Web" }).getAttribute("href")).toBe("https://acme.test")
    const evil = screen.getByRole("row", { name: /Evil/ })
    expect(within(evil).queryByRole("link", { name: "Web" })).toBeNull()
  })

  it("abre la ficha al pulsar la fila y pide la evidencia", async () => {
    render(<CompanyTargetsTable targets={targets} />)
    fireEvent.click(screen.getByRole("row", { name: /Acme/ }))
    expect(await screen.findByRole("heading", { name: "Acme" })).toBeTruthy()
    await waitFor(() => expect(getCompanyTarget).toHaveBeenCalledWith("1"))
  })

  it("no abre la ficha al pulsar un enlace de la fila", () => {
    render(<CompanyTargetsTable targets={targets} />)
    const link = within(screen.getByRole("row", { name: /Acme/ })).getByRole("link", { name: "Web" })
    link.addEventListener("click", (e) => e.preventDefault())
    fireEvent.click(link)
    expect(screen.queryByRole("heading", { name: "Acme" })).toBeNull()
  })

  it("abre la ficha con el botón Ver detalle", async () => {
    render(<CompanyTargetsTable targets={targets} />)
    fireEvent.click(screen.getByRole("button", { name: "Ver detalle de Acme" }))
    expect(await screen.findByRole("heading", { name: "Acme" })).toBeTruthy()
  })
})

describe("CompanyTargetsTable · ficha y columnas", () => {
  it("si la fila desaparece tras revalidar, la ficha se cierra y no se reabre sola", async () => {
    const { rerender } = render(<CompanyTargetsTable targets={targets} />)
    fireEvent.click(screen.getByRole("row", { name: /Acme/ }))
    expect(await screen.findByRole("heading", { name: "Acme" })).toBeTruthy()
    rerender(<CompanyTargetsTable targets={[targets[1]]} />)
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Acme" })).toBeNull())
    rerender(<CompanyTargetsTable targets={targets} />)
    expect(screen.queryByRole("heading", { name: "Acme" })).toBeNull()
  })

  it("la columna Detalle no se puede ocultar desde el menú Columnas", async () => {
    render(<CompanyTargetsTable targets={targets} />)
    fireEvent.click(screen.getByRole("button", { name: /Columnas/ }))
    const item = await screen.findByRole("menuitemcheckbox", { name: "Detalle" })
    expect(item.getAttribute("aria-disabled") === "true" || item.hasAttribute("data-disabled")).toBe(true)
  })
})

describe("CompanyDetailSheet sin open (modo del mapa)", () => {
  it("mantiene su botón Ver detalle y abre la ficha", async () => {
    render(<CompanyDetailSheet target={targets[0]} />)
    fireEvent.click(screen.getByRole("button", { name: "Ver detalle" }))
    expect(await screen.findByRole("heading", { name: "Acme" })).toBeTruthy()
  })
})
