import { afterEach, expect, it } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { PagePlaceholder } from "./page-placeholder"

afterEach(cleanup)

it("dice que la pantalla está en preparación y qué se podrá hacer, sin jerga interna", () => {
  const { container } = render(<PagePlaceholder title="Ofertas" description="Lo que ofrece el mercado." features={["Buscar ofertas", "Ver el historial"]} />)
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Ofertas")
  expect(screen.getByText("En preparación")).toBeTruthy()
  expect(screen.getAllByRole("listitem").map((l) => l.textContent)).toEqual(["Buscar ofertas", "Ver el historial"])
  expect(container.textContent).not.toMatch(/REQ-|Project KG|Design system|findwork/i)
})
