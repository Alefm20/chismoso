import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { ConfidenceBadge } from "./confidence-badge"
import { chartGeometry, PriceHistoryChart } from "./price-history-chart"
import { SourceLink, webAddress } from "./source-link"

afterEach(cleanup)

describe("ConfidenceBadge", () => {
  it.each([
    ["confirmed", "Confirmado"],
    ["rumor", "Rumor"],
    ["doubtful", "Dudoso"],
  ] as const)("%s se lee «%s» y lleva su icono: no depende del color", (level, text) => {
    render(<ConfidenceBadge level={level} />)
    expect(screen.getByText(text).querySelector("svg")).toBeTruthy()
  })
})

describe("SourceLink", () => {
  it("abre fuera sin dar datos, con el sitio y la fecha a la vista", () => {
    render(<SourceLink name="Tienda Demo" href="https://www.demo.example/panel?id=1" date="2026-12-19" />)
    const link = screen.getByRole("link", { name: /Tienda Demo.*demo\.example.*otra pestaña/ })
    expect(link.getAttribute("rel")).toBe("noopener noreferrer")
    expect(link.getAttribute("target")).toBe("_blank")
    expect(screen.getByText("19 dic 2026")).toBeTruthy()
  })

  it.each(["javascript:alert(1)", "data:text/html,x", "tel:+5350000000", "mailto:a@example.com", "//demo.example", "demo.example", "https://banco.example@demo.example/", ""])("«%s» no es un enlace", (href) => {
    render(<SourceLink name="Tienda Demo" href={href} />)
    expect(screen.getByText("Tienda Demo")).toBeTruthy()
    expect(screen.queryByRole("link")).toBeNull()
  })

  it("un dominio con letras que imitan a otras se enseña como es", () => {
    expect(webAddress("https://аpple.example/")?.host).toMatch(/^xn--/)
  })

  it("no repite el sitio si ya es el nombre", () => {
    render(<SourceLink name="demo.example" href="https://demo.example" />)
    expect(screen.getAllByText(/demo\.example/)).toHaveLength(1)
  })
})

describe("PriceHistoryChart", () => {
  const points = [
    { date: "2026-12-01", price: "10.0000" },
    { date: "2026-12-10", price: "8.5000" },
    { date: "2026-12-21", price: "12.2500" },
  ]

  it("coloca cada punto en su fecha, no a distancias iguales", () => {
    const { coords, minIndex, maxIndex } = chartGeometry(points)
    expect([minIndex, maxIndex]).toEqual([1, 2])
    expect(coords.map((c) => c.x)).toEqual([0, 45, 100])
    expect(coords.map((c) => Math.round(c.y))).toEqual([60, 100, 0])
  })

  it("un solo precio, o siempre el mismo, va en el centro", () => {
    expect(chartGeometry([points[0]]).coords).toEqual([{ x: 50, y: 50 }])
    expect(chartGeometry([points[0], { ...points[0], date: "2026-12-05" }]).coords.map((c) => c.y)).toEqual([50, 50])
  })

  it("dice con palabras de dónde a dónde va, el mínimo y el máximo", () => {
    render(<PriceHistoryChart points={[...points].reverse()} currency="USD" label="Precio del panel" />)
    const text = screen.getByText(/^De 10\.00/).textContent!.replace(/\u00a0/g, " ")
    expect(text).toBe("De 10.00 USD (1 dic 2026) a 12.25 USD (21 dic 2026). Mínimo: 8.50 USD. Máximo: 12.25 USD.")
  })

  it("se recorre con el teclado y lo elegido se anuncia y se ve", () => {
    render(<PriceHistoryChart points={points} currency="USD" label="Precio del panel" />)
    const slider = screen.getByRole("slider", { name: /Precio del panel/ })
    const value = () => slider.getAttribute("aria-valuetext")!.replace(/\u00a0/g, " ")
    expect(slider.tabIndex).toBe(0)
    expect(value()).toBe("21 dic 2026: 12.25 USD")
    fireEvent.keyDown(slider, { key: "ArrowLeft" })
    expect(value()).toBe("10 dic 2026: 8.50 USD")
    fireEvent.keyDown(slider, { key: "Home" })
    fireEvent.keyDown(slider, { key: "ArrowLeft" })
    expect(value()).toBe("1 dic 2026: 10.00 USD")
    expect(screen.getByText(/^1 dic 2026: 10\.00/)).toBeTruthy()
    fireEvent.keyDown(slider, { key: "End" })
    expect(slider.getAttribute("aria-valuenow")).toBe("3")
  })

  it("los mismos datos están en una tabla", () => {
    render(<PriceHistoryChart points={points} currency="USD" label="Precio del panel" />)
    const button = screen.getByRole("button", { name: "Ver los datos en una tabla" })
    expect(button.getAttribute("aria-expanded")).toBe("false")
    fireEvent.click(button)
    const table = screen.getByRole("table", { name: "Precio del panel" })
    expect(within(table).getAllByRole("row")).toHaveLength(4)
    expect(within(table).getByText("10 dic 2026").closest("tr")!.textContent).toContain("8.50")
    fireEvent.click(screen.getByRole("button", { name: "Ocultar la tabla" }))
    expect(screen.queryByRole("table")).toBeNull()
  })

  it("quien la usa puede poner su propia tabla, con más columnas", () => {
    render(<PriceHistoryChart points={points} currency="USD" table={<p>Mi tabla</p>} defaultTableOpen />)
    expect(screen.getByText("Mi tabla")).toBeTruthy()
  })

  it("sin puntos lo dice", () => {
    render(<PriceHistoryChart points={[]} currency="USD" />)
    expect(screen.getByText("Todavía no hay precios que dibujar.")).toBeTruthy()
    expect(screen.queryByRole("slider")).toBeNull()
  })
})
