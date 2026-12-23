import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DateRange, isValidRange } from "./date-range"
import { FileImport, parseCsv, validateRows } from "./file-import"

afterEach(cleanup)

describe("DateRange", () => {
  it("valida desde ≤ hasta", () => {
    expect(isValidRange({ from: "2026-01-02", to: "2026-01-01" })).toBe(false)
    const onChange = vi.fn()
    render(<DateRange value={{ from: "2026-02-01", to: "2026-01-01" }} onChange={onChange} />)
    expect(screen.getByRole("alert").textContent).toContain("posterior")
    fireEvent.change(screen.getByLabelText("Hasta"), { target: { value: "2026-03-01" } })
    expect(onChange).toHaveBeenCalledWith({ from: "2026-02-01", to: "2026-03-01" })
  })
})

describe("FileImport", () => {
  it("parsea CSV con «;» y comillas", () => {
    const { headers, rows } = parseCsv('sku;nombre\nA1;"Arroz; 1 kg"\n')
    expect(headers).toEqual(["sku", "nombre"])
    expect(rows).toEqual([{ sku: "A1", nombre: "Arroz; 1 kg" }])
  })

  it("marca errores por fila con su número de línea", () => {
    const rows = validateRows([{ sku: "A1" }, { sku: "" }], (r) => (r.sku ? [] : ["Falta el SKU"]))
    expect(rows[1]).toEqual({ line: 3, values: { sku: "" }, errors: ["Falta el SKU"] })
  })

  it("muestra la vista previa e importa solo las filas válidas", async () => {
    const onConfirm = vi.fn()
    const { container } = render(
      <FileImport columns={["sku", "precio"]} validate={(r) => (r.precio ? [] : ["Falta el precio"])} onConfirm={onConfirm} />,
    )
    const file = new File(["sku,precio\nA1,10\nA2,\n"], "productos.csv", { type: "text/csv" })
    const input = container.querySelector('input[type="file"]')!
    await act(async () => {
      fireEvent.change(input, { target: { files: [file] } })
    })
    expect(await screen.findByText("1 válidas")).toBeTruthy()
    expect(screen.getByText("1 con errores")).toBeTruthy()
    expect(screen.getByText("Falta el precio")).toBeTruthy()
    fireEvent.click(screen.getByRole("button", { name: "Importar 1 filas válidas" }))
    expect(onConfirm).toHaveBeenCalledWith([{ sku: "A1", precio: "10" }])
  })

  it("avisa si faltan columnas", async () => {
    const { container } = render(<FileImport columns={["sku", "precio"]} validate={() => []} onConfirm={vi.fn()} />)
    const file = new File(["sku\nA1\n"], "x.csv", { type: "text/csv" })
    await act(async () => {
      fireEvent.change(container.querySelector('input[type="file"]')!, { target: { files: [file] } })
    })
    expect((await screen.findByRole("alert")).textContent).toContain("Faltan columnas: precio")
  })
})
