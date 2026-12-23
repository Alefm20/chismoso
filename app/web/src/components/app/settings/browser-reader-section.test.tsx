import { afterEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"

const getBrowserReaderStatus = vi.hoisted(() => vi.fn())
vi.mock("@/server-actions/collection", () => ({ getBrowserReaderStatus }))
const { BrowserReaderSection } = await import("./browser-reader-section")

afterEach(() => {
  cleanup()
  getBrowserReaderStatus.mockReset()
})
const answer = (status: string) => getBrowserReaderStatus.mockResolvedValueOnce({ data: { status }, error: null })

it.each([
  ["CONECTADO", "Conectado", /Listo para leer/],
  ["SIN_CONFIGURAR", "Sin configurar", /Las demás tiendas se leen igual/],
  ["CAIDO", "Caído", /no se dan por agotadas/],
])("%s se dice con palabras y con qué supone", async (status, label, text) => {
  answer(status)
  render(<BrowserReaderSection />)
  expect(await screen.findByText(label)).toBeTruthy()
  expect(screen.getByText(text)).toBeTruthy()
})

it("se puede comprobar otra vez", async () => {
  answer("CAIDO")
  answer("CONECTADO")
  render(<BrowserReaderSection />)
  await screen.findByText("Caído")
  await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Comprobar otra vez" })))
  expect(await screen.findByText("Conectado")).toBeTruthy()
})

it("un fallo al preguntar no se confunde con que esté caído, y sin permiso lo dice", async () => {
  getBrowserReaderStatus.mockResolvedValueOnce({ data: null, error: "Algo ha fallado", status: 500 })
  render(<BrowserReaderSection />)
  expect(await screen.findByText("No se pudo comprobar")).toBeTruthy()
  expect(screen.queryByText("Caído")).toBeNull()
  cleanup()
  getBrowserReaderStatus.mockResolvedValueOnce({ data: null, error: "No", status: 403 })
  render(<BrowserReaderSection />)
  expect(await screen.findByText("No tienes permiso para ver esto")).toBeTruthy()
})
