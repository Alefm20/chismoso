import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { useState } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { FilterBar } from "@/components/ds/data/filter-bar"
import { pickOption } from "./pick-option.test-data"
import { ProductPicker, type ProductOption } from "./product-picker"

const A = { id: "a", name: "Demo SX-550", detail: "Paneles" }
const B = { id: "b", name: "Demo SX-600" }
// cmdk los usa y jsdom no los tiene.
vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
Element.prototype.scrollIntoView ??= () => {}
afterEach(cleanup)

function Harness({ search, initial = null, onChange }: { search: (q: string) => Promise<ProductOption[]>; initial?: ProductOption | null; onChange?: (v: ProductOption | null) => void }) {
  const [value, setValue] = useState<ProductOption | null>(initial)
  return (
    <ProductPicker
      id="p"
      label="Marca y modelo"
      placeholder="Sin elegir"
      value={value}
      search={search}
      error="Falta"
      onChange={(v) => {
        setValue(v)
        onChange?.(v)
      }}
    />
  )
}
const open = async () => {
  fireEvent.click(screen.getByRole("combobox", { name: /Marca y modelo/ }))
  return screen.findByPlaceholderText("Buscar…")
}

it("busca en el servidor, no solo entre lo cargado, y enseña lo elegido", async () => {
  const search = vi.fn(async (q: string) => (q ? [B] : [A]))
  const onChange = vi.fn()
  render(<Harness search={search} onChange={onChange} />)
  const trigger = screen.getByRole("combobox", { name: /Marca y modelo/ })
  expect(trigger.textContent).toContain("Sin elegir")
  expect(trigger.getAttribute("aria-describedby")).toBe("p-error")
  expect(search).not.toHaveBeenCalled()
  const input = await open()
  expect(await screen.findByRole("option", { name: /Demo SX-550/ })).toBeTruthy()
  fireEvent.change(input, { target: { value: "600" } })
  fireEvent.click(await screen.findByRole("option", { name: "Demo SX-600" }))
  expect(search.mock.calls.map(([q]) => q)).toEqual(["", "600"])
  expect(onChange).toHaveBeenCalledWith(B)
  await waitFor(() => expect(trigger.textContent).toContain("Demo SX-600"))
})

it("una respuesta lenta no pisa a la última búsqueda", async () => {
  const pending: Record<string, (v: ProductOption[]) => void> = {}
  render(<Harness search={(q) => new Promise((r) => (pending[q] = r))} />)
  const input = await open()
  fireEvent.change(input, { target: { value: "600" } })
  await waitFor(() => expect(pending["600"]).toBeTruthy())
  await act(async () => pending["600"]([B]))
  await act(async () => pending[""]([A]))
  expect(screen.getAllByRole("option").map((o) => o.textContent)).toEqual(["Demo SX-600"])
})

it("se puede quitar lo elegido", async () => {
  const onChange = vi.fn()
  render(<Harness search={async () => [A]} initial={A} onChange={onChange} />)
  await open()
  fireEvent.click(await screen.findByRole("option", { name: "Quitar la selección" }))
  expect(onChange).toHaveBeenCalledWith(null)
})

it("sin resultados y con fallo lo dice, y se puede reintentar", async () => {
  const search = vi.fn<(q: string) => Promise<ProductOption[]>>().mockRejectedValueOnce(new Error("x")).mockResolvedValue([])
  render(<Harness search={search} />)
  await open()
  fireEvent.click(await screen.findByRole("button", { name: "Reintentar" }))
  expect(await screen.findByText("No hay nada que coincida.")).toBeTruthy()
})

it("un filtro puede vaciar a los que dependen de él", async () => {
  const onChange = vi.fn()
  render(
    <FilterBar
      values={{ q: "x", type: "a", category: "c", other: "o" }}
      onChange={onChange}
      selects={[
        { id: "type", label: "Tipo", clears: ["category"], options: [{ value: "a", label: "A" }, { value: "b", label: "B" }] },
        { id: "category", label: "Categoría", options: [{ value: "c", label: "C" }] },
      ]}
    />,
  )
  await pickOption(/Tipo/, "B")
  expect(onChange).toHaveBeenCalledWith({ q: "x", type: "b", category: "", other: "o" })
})
