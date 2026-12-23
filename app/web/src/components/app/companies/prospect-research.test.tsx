import { afterEach, describe, expect, it } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import type { CompanyTargetListItem, Evidence } from "@/lib/api/company-types"
import { CompanyContacts, ProspectResearch } from "./prospect-research"

afterEach(cleanup)

const target = {
  id: "t1",
  score: 85,
  classification: "Prioritario",
  scoreBreakdown: { services: 25, need: 20, economic: 10, contact: 10, external: 10, location: 10 },
  need: "Citas solo por teléfono",
  needKind: "DEMONSTRATED",
  offer: "Reserva online",
  fitRationale: "Ya hizo agendas",
  confidence: "HIGH",
  researchedAt: "2026-12-08T10:00:00.000Z",
  company: {
    district: "Coyoacán",
    metroArea: "CDMX",
    contacts: [
      {
        id: "c1",
        companyId: "co1",
        type: "EMAIL",
        value: "hola@clinica.example",
        personName: "Ana",
        role: "Directora",
        sourceUrl: "https://clinica.example/contacto",
        createdAt: "2026-12-08T10:00:00.000Z",
      },
    ],
  },
} as unknown as CompanyTargetListItem

const evidenceFixture = [
    {
      id: "e1",
      entityType: "CompanyTarget",
      entityId: "t1",
      url: "https://clinica.example/citas",
      excerpt: "Agenda por teléfono",
      type: "FACT",
      retrievedAt: "2026-12-08T10:00:00.000Z",
      createdAt: "2026-12-08T10:00:00.000Z",
    },
  ] as Evidence[]

describe("ProspectResearch", () => {
  it("shows score breakdown, classification, need, offer, fit, zone and evidence links", () => {
    render(<ProspectResearch target={target} evidence={evidenceFixture} />)
    expect(screen.getByText("Prioritario")).toBeTruthy()
    expect(screen.getByText("85/100")).toBeTruthy()
    expect(screen.getByText("Servicios")).toBeTruthy()
    expect(screen.getByText("20/25")).toBeTruthy()
    expect(screen.getByText("Demostrada")).toBeTruthy()
    expect(screen.getByText("Citas solo por teléfono")).toBeTruthy()
    expect(screen.getByText("Reserva online")).toBeTruthy()
    expect(screen.getByText("Ya hizo agendas")).toBeTruthy()
    expect(screen.getByText("Coyoacán · CDMX")).toBeTruthy()
    const evidence = screen.getByRole("link", { name: "https://clinica.example/citas" })
    expect(evidence.getAttribute("href")).toBe("https://clinica.example/citas")
    expect(screen.getByText("Agenda por teléfono")).toBeTruthy()
  })

  it("lists contacts with a link to their public source", () => {
    render(<CompanyContacts contacts={target.company.contacts} />)
    expect(screen.getByText("Ana")).toBeTruthy()
    const source = screen.getByRole("link", { name: /Fuente de hola@clinica.example/ })
    expect(source.getAttribute("href")).toBe("https://clinica.example/contacto")
  })

  it("renders nothing for a target without research", () => {
    const { container } = render(
      <ProspectResearch
        target={{ ...target, scoreBreakdown: null, researchedAt: null } as CompanyTargetListItem}
        evidence={[]}
      />,
    )
    expect(container.textContent).toBe("")
  })

  it("does not render non-http(s) evidence or source URLs as links", () => {
    const { container } = render(
      <>
        <ProspectResearch
          target={target}
          evidence={[{ ...evidenceFixture[0], url: "javascript:alert(1)" }]}
        />
        <CompanyContacts
          contacts={[{ ...target.company.contacts[0], sourceUrl: "javascript:alert(2)" }]}
        />
      </>,
    )
    expect(container.querySelectorAll("a")).toHaveLength(0)
    expect(screen.getByText("javascript:alert(1)")).toBeTruthy()
    expect(screen.getByText("Fuente: javascript:alert(2)")).toBeTruthy()
  })

  it("muestra el porqué de cada criterio con enlaces http(s) y el cálculo del servidor", async () => {
    const withRationale = {
      ...target,
      scoreRationale: {
        need: {
          reason: "Solo agenda por teléfono",
          evidenceUrls: ["https://clinica.example/citas", "javascript:alert(1)"],
          serverReason: "Tope por necesidad inferida",
        },
      },
    } as unknown as CompanyTargetListItem
    render(<ProspectResearch target={withRationale} />)
    expect(screen.queryByRole("button", { name: /por qué.*servicios/i })).toBeNull()
    const trigger = screen.getByRole("button", { name: /por qué.*necesidad/i })
    trigger.focus()
    fireEvent.click(trigger)
    expect(await screen.findByText("Solo agenda por teléfono")).toBeTruthy()
    expect(screen.getByText(/Calculado por FindWork/)).toBeTruthy()
    expect(screen.getByText(/Tope por necesidad inferida/)).toBeTruthy()
    const link = screen.getByRole("link", { name: "https://clinica.example/citas" })
    expect(link.getAttribute("rel")).toBe("noopener noreferrer")
    expect(screen.queryByRole("link", { name: /javascript/ })).toBeNull()
  })

  it("deduplica la evidencia por url y extracto", () => {
    const dup = [
      ...evidenceFixture,
      { ...evidenceFixture[0], id: "e2", excerpt: "  Agenda por teléfono " },
    ] as Evidence[]
    render(<ProspectResearch target={target} evidence={dup} />)
    expect(screen.getAllByText("Agenda por teléfono")).toHaveLength(1)
    expect(screen.getByText("Evidencia (1)")).toBeTruthy()
  })
})
