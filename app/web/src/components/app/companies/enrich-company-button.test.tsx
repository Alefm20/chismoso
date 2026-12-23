import { afterEach, describe, expect, it, vi } from "vitest"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { EnrichCompanyButton, EnrichmentSummary } from "./enrich-company-button"
import type { CompanyEnrichment } from "@/lib/api/company-types"
import { enrichCompany, getCompanyEnrichment, getLatestCompanyEnrichment } from "@/server-actions/company-enrichment"

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }))
vi.mock("@/server-actions/company-enrichment", () => ({
  enrichCompany: vi.fn(),
  getCompanyEnrichment: vi.fn(),
  getLatestCompanyEnrichment: vi.fn(async () => ({ data: null, error: null })),
}))

afterEach(cleanup)

const done = {
  id: "e1",
  status: "COMPLETED",
  error: null,
  result: {
    website: "https://acme.example/",
    pagesVisited: ["https://acme.example/", "https://acme.example/nosotros"],
    blockedByRobots: ["https://acme.example/contacto"],
    errors: [],
    fieldsUpdated: ["description", "technologies"],
    contactsAdded: [{ type: "EMAIL", value: "hola@acme.example", sourceUrl: "https://acme.example/nosotros" }],
    hiringSignalsAdded: [{ url: "https://acme.example/empleo" }],
    technologiesFound: ["React"],
    targetsResearched: ["t1"],
  },
} as unknown as CompanyEnrichment

describe("Investigar web", () => {
  it("está desactivado si la empresa no tiene web", () => {
    render(<EnrichCompanyButton company={{ id: "c1", website: null, domain: null }} />)
    const button = screen.getByRole("button", { name: /investigar web/i }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
  })

  it("resume campos, contactos, señales y páginas bloqueadas por robots", () => {
    render(<EnrichmentSummary enrichment={done} />)
    const text = screen.getByRole("status").textContent ?? ""
    expect(text).toMatch(/2 páginas visitadas/)
    expect(text).toMatch(/Descripción, Tecnologías/)
    expect(text).toMatch(/hola@acme\.example/)
    expect(text).toMatch(/1 señal de contratación/)
    expect(text).toMatch(/acme\.example\/contacto/)
  })

  it("muestra el error si falla", () => {
    render(
      <EnrichmentSummary
        enrichment={{ ...done, status: "FAILED", result: null, error: "dominio denegado" }}
      />,
    )
    expect(screen.getByRole("alert").textContent).toMatch(/dominio denegado/)
  })

  it("al abrir carga el último enriquecimiento y reanuda el polling si está en curso", async () => {
    vi.mocked(getLatestCompanyEnrichment).mockResolvedValueOnce({
      data: { ...done, status: "RUNNING", result: null },
      error: null,
    })
    vi.mocked(getCompanyEnrichment).mockResolvedValue({ data: done, error: null })
    const { container } = render(
      <EnrichCompanyButton company={{ id: "c1", website: "https://acme.example/", domain: null }} />,
    )
    const view = within(container)
    expect(getLatestCompanyEnrichment).toHaveBeenCalledWith("c1")
    expect(await view.findByText(/Investigando la web/)).toBeTruthy()
    await waitFor(() => expect(getCompanyEnrichment).toHaveBeenCalledWith("e1"), { timeout: 5000 })
    expect(await view.findByText(/2 páginas visitadas/)).toBeTruthy()
  })
})

const agentDone = {
  id: "e2",
  status: "COMPLETED",
  mode: "AGENT",
  tokensUsed: 1200,
  error: null,
  result: {
    mode: "AGENT",
    website: "https://acme.example/",
    pagesVisited: ["https://acme.example/", "https://www.linkedin.com/company/acme"],
    blockedByRobots: [],
    errors: [],
    fieldsUpdated: ["industry"],
    contactsAdded: [{ type: "EMAIL", value: "rrhh@acme.example", sourceUrl: "https://acme.example/" }],
    hiringSignalsAdded: [],
    technologiesFound: [],
    targetsResearched: [],
    summary: "Acme es una consultora de software.",
    changes: [
      { field: "industry", before: null, after: "Software", sourceUrl: "https://acme.example/" },
      { field: "city", before: "Madrid", after: "Sevilla", sourceUrl: "javascript:alert(1)" },
    ],
    discarded: [{ kind: "contact", key: "x@y.z", url: "https://y.z/", reason: "no verificable" }],
    blocked: [{ url: "https://acme.example/privado", reason: "robots.txt" }],
  },
} as unknown as CompanyEnrichment

describe("Investigar con IA", () => {
  it("está habilitado sin web y lanza el modo AGENT", async () => {
    vi.mocked(enrichCompany).mockResolvedValueOnce({ data: agentDone, error: null })
    render(<EnrichCompanyButton company={{ id: "c9", website: null, domain: null }} />)
    const ai = screen.getByRole("button", { name: /investigar con ia/i }) as HTMLButtonElement
    expect(ai.disabled).toBe(false)
    expect((screen.getByRole("button", { name: /investigar web/i }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(ai)
    await waitFor(() => expect(enrichCompany).toHaveBeenCalledWith("c9", "AGENT"))
  })

  it("resume cambios del agente con enlaces solo http(s)", () => {
    render(<EnrichmentSummary enrichment={agentDone} />)
    const status = screen.getByRole("status")
    const text = status.textContent ?? ""
    expect(text).toMatch(/consultora de software/)
    expect(text).toMatch(/Sector: — → Software/)
    expect(text).toMatch(/Ciudad: Madrid → Sevilla/)
    expect(text).toMatch(/rrhh@acme\.example/)
    expect(text).toMatch(/2 páginas consultadas/)
    expect(text).toMatch(/no verificable/)
    expect(text).toMatch(/acme\.example\/privado/)
    const hrefs = Array.from(status.querySelectorAll("a")).map((a) => a.getAttribute("href"))
    expect(hrefs).toContain("https://acme.example/")
    expect(hrefs.some((h) => h?.startsWith("javascript:"))).toBe(false)
    for (const a of Array.from(status.querySelectorAll("a"))) {
      expect(a.getAttribute("rel")).toBe("noopener noreferrer")
    }
  })

  it("muestra el error si el agente falla", () => {
    render(
      <EnrichmentSummary enrichment={{ ...agentDone, status: "FAILED", result: null, error: "sin presupuesto" }} />,
    )
    expect(screen.getByRole("alert").textContent).toMatch(/sin presupuesto/)
  })

  it("avisa de investigación superficial y muestra los resultados de búsqueda", () => {
    const shallow = {
      ...agentDone,
      result: { ...agentDone.result!, pagesVisited: ["https://acme.example/"], searchResults: ["https://a.example", "https://b.example"] },
    } as unknown as CompanyEnrichment
    render(<EnrichmentSummary enrichment={shallow} />)
    const text = screen.getByRole("status").textContent ?? ""
    expect(text).toMatch(/Investigación superficial: solo se leyó 1 página/)
    expect(text).toMatch(/2 resultados de búsqueda/)
  })

  it("no avisa con dos o más páginas leídas", () => {
    render(<EnrichmentSummary enrichment={agentDone} />)
    expect(screen.getByRole("status").textContent).not.toMatch(/superficial/)
  })
})
