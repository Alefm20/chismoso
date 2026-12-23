import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { DateRange, isValidRange } from "./date-range"
import { ApiError } from "@/lib/api/api-errors"
import { FileImport, parseCsv, validateRows, type ParsedRow } from "./file-import"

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

  describe("mientras importa", () => {
    async function ready(onConfirm: (rows: Record<string, string>[]) => Promise<void>) {
      const { container } = render(<FileImport columns={["sku"]} validate={() => []} onConfirm={onConfirm} />)
      const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
      await act(async () => fireEvent.change(input, { target: { files: [new File(["sku\nA1\n"], "x.csv", { type: "text/csv" })] } }))
      return { input, button: await screen.findByRole("button", { name: "Importar 1 filas válidas" }) }
    }

    it("un doble clic importa una sola vez, y al terminar no queda nada que repetir", async () => {
      let finish = () => {}
      const onConfirm = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)))
      const { input, button } = await ready(onConfirm)
      // Los dos clics antes de que React pinte el botón bloqueado.
      act(() => {
        button.click()
        button.click()
      })
      expect(onConfirm).toHaveBeenCalledTimes(1)
      expect(screen.getByRole("button", { name: "Importando…" }).hasAttribute("disabled")).toBe(true)
      expect(screen.getByRole("button", { name: "Cancelar" }).hasAttribute("disabled")).toBe(true)
      expect(input.disabled).toBe(true)
      await act(async () => finish())
      expect(screen.queryByRole("button", { name: /Importar|Importando/ })).toBeNull()
      expect(input.disabled).toBe(false)
    })

    it("si falla, lo dice y se puede repetir con el mismo archivo", async () => {
      const onConfirm = vi.fn().mockRejectedValueOnce(new Error("x")).mockResolvedValue(undefined)
      const { button } = await ready(onConfirm)
      await act(async () => fireEvent.click(button))
      expect(screen.getByRole("alert").textContent).toContain("Prueba otra vez")
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Importar 1 filas válidas" })))
      expect(onConfirm).toHaveBeenCalledTimes(2)
      expect(screen.queryByRole("alert")).toBeNull()
    })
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

describe("FileImport con el archivo leído por el servidor", () => {
  const COLUMNS = [{ key: "sku", label: "Código" }, { key: "precio", label: "Precio", align: "end" as const }]
  const NEW = { badge: { label: "Nueva", variant: "secondary" as const }, errors: [] }
  const ROWS: ParsedRow[] = [
    { line: 2, values: { sku: "A1", precio: "10" }, ...NEW },
    { line: 3, values: { sku: "A2", precio: "20" }, errors: [], skip: true, note: "Guardada: 19", badge: { label: "Ya existe", variant: "outline" } },
    { line: 4, values: { sku: "A3" }, errors: ["Falta el precio"] },
  ]
  const setup = ({ read = async () => ROWS }: { read?: (file: File) => Promise<ParsedRow[]> } = {}) => {
    const onConfirm = vi.fn(async () => {})
    const { container } = render(<FileImport columns={COLUMNS} read={read} accept=".csv,.xlsx" labels={{ valid: ["nueva", "nuevas"], skipped: ["ya existe", "ya existen"] }} onConfirm={onConfirm} />)
    const input = container.querySelector<HTMLInputElement>('input[type="file"]')!
    return { onConfirm, input, choose: (name = "x.xlsx") => act(async () => fireEvent.change(input, { target: { files: [new File(["x"], name)] } })) }
  }

  it("enseña cada fila con su estado y su motivo, e importa solo las nuevas", async () => {
    const { choose, onConfirm } = setup()
    await choose()
    for (const text of ["1 nueva", "1 ya existe", "1 con errores", "Nueva", "Ya existe", "Guardada: 19", "Falta el precio"]) expect(screen.getByText(text)).toBeTruthy()
    expect(screen.getByRole("columnheader", { name: "Código" })).toBeTruthy()
    // Lo que hay que mirar va primero.
    expect(screen.getAllByRole("row").slice(1).map((r) => r.firstElementChild?.textContent)).toEqual(["4", "2", "3"])
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Importar 1 nueva" })))
    expect(onConfirm).toHaveBeenCalledWith([{ sku: "A1", precio: "10" }])
  })

  it("si no hay nada nuevo no se puede importar", async () => {
    const { choose } = setup({ read: async () => ROWS.slice(1) })
    await choose()
    expect(screen.getByRole("button", { name: "Importar 0 nuevas" }).hasAttribute("disabled")).toBe(true)
  })

  it("si el servidor no puede leerlo, dice por qué y quita la vista previa anterior", async () => {
    const read = vi.fn().mockResolvedValueOnce(ROWS).mockRejectedValueOnce(new ApiError(422, "El archivo está vacío"))
    const { choose } = setup({ read })
    await choose()
    await choose("vacio.csv")
    expect(screen.getByRole("alert").textContent).toContain("vacio.csv: El archivo está vacío")
    expect(screen.queryByRole("table")).toBeNull()
  })

  it("mientras lee no se puede elegir otro, y después se puede repetir el mismo", async () => {
    let finish: (rows: ParsedRow[]) => void = () => {}
    const { choose, input } = setup({ read: () => new Promise((resolve) => (finish = resolve)) })
    const cleared = vi.spyOn(input, "value", "set")
    await choose()
    expect(input.disabled).toBe(true)
    expect(screen.getByRole("status").textContent).toContain("Leyendo x.xlsx")
    await act(async () => finish(ROWS))
    expect(input.disabled).toBe(false)
    expect(cleared).toHaveBeenCalledWith("")
  })

  it("con muchas filas se pasa de página: se pueden ver todas", async () => {
    const many = Array.from({ length: 45 }, (_, i) => ({ line: i + 2, values: { sku: `S${i}` }, ...NEW }))
    const { choose } = setup({ read: async () => many })
    await choose()
    expect(screen.queryByText("S44")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Última página" }))
    expect(screen.getByText("S44")).toBeTruthy()
  })
})
