import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { AppliedRate } from "../data/applied-rate"
import { ExchangeRatePicker } from "./exchange-rate-picker"
import { SelectField } from "./fields"
import { MoneyInput, readMoney } from "./money-input"
import { pickOption } from "./pick-option.test-data"

afterEach(cleanup)

const field = () => screen.getByLabelText("Precio") as HTMLInputElement
const write = (value: string) => fireEvent.change(field(), { target: { value } })

describe("MoneyInput", () => {
  it.each([
    ["1234,56 USD", { amount: "1234.56", currency: "USD" }],
    ["1.234,56", { amount: "1234.56", currency: "CUP" }],
    ["12345678901234,01", { amount: "12345678901234.01", currency: "CUP" }],
  ])("«%s» sale como texto decimal", (typed, money) => {
    const onChange = vi.fn()
    render(<MoneyInput label="Precio" onChange={onChange} />)
    write(typed)
    expect(onChange).toHaveBeenLastCalledWith(money, null)
  })

  it("lo ambiguo no sale: explica cómo escribirlo al dejar el campo", () => {
    const onChange = vi.fn()
    render(<MoneyInput label="Precio" onChange={onChange} />)
    write("1.234")
    expect(onChange).toHaveBeenLastCalledWith(null, expect.stringContaining("dos maneras"))
    expect(screen.queryByRole("alert")).toBeNull()
    fireEvent.blur(field())
    expect(screen.getByRole("alert").textContent).toContain("Escribe 1234 si son miles")
    expect(field().getAttribute("aria-invalid")).toBe("true")
  })

  it("vacío no es un error, y una moneda que no se ofrece sí", () => {
    const onChange = vi.fn()
    render(<MoneyInput label="Precio" currencies={["CUP", "USD"]} onChange={onChange} />)
    write("15 EUR")
    expect(onChange).toHaveBeenLastCalledWith(null, "Aquí no se puede usar la moneda EUR.")
    write("")
    expect(onChange).toHaveBeenLastCalledWith(null, null)
  })

  it("en un formulario, readMoney distingue vacío, válido y mal escrito", () => {
    const { container } = render(
      <form>
        <MoneyInput label="Precio" name="price" defaultValue={{ amount: "1234.5000", currency: "USD" }} />
      </form>,
    )
    const read = () => readMoney(new FormData(container.querySelector("form")!), "price")
    expect(field().value).toBe("1,234.50")
    expect(read()).toEqual({ money: { amount: "1234.5", currency: "USD" }, error: null })
    write("1,234")
    expect(read()).toEqual({ money: null, error: expect.stringContaining("dos maneras") })
    write("")
    expect(read()).toEqual({ money: null, error: null })
  })

  it("enseña al editar todos los decimales guardados, sin redondear", () => {
    render(<MoneyInput label="Precio" defaultValue={{ amount: "10.1234", currency: "USD" }} />)
    expect(field().value).toBe("10.1234")
  })
})

describe("SelectField controlado", () => {
  it("avisa del cambio y enseña el valor que le dan", async () => {
    const onValueChange = vi.fn()
    render(<SelectField id="s" label="Serie" value="a" onValueChange={onValueChange} options={[{ value: "a", label: "Una" }, { value: "b", label: "Otra" }]} />)
    await pickOption("Serie", "Otra")
    expect(onValueChange).toHaveBeenCalledWith("b")
    expect(screen.getByRole("combobox", { name: "Serie" }).textContent).toContain("Una")
  })
})

describe("AppliedRate", () => {
  it("dice la tasa, su fecha y si es antigua", () => {
    const { rerender } = render(<AppliedRate from="USD" to="CUP" rate="420.0000" date="2026-12-20" today="2026-12-23" />)
    expect(document.body.textContent).toContain("1 USD = 420.00 CUP")
    expect(document.body.textContent).toContain("Del 20 dic 2026")
    expect(screen.queryByText(/Antigua/)).toBeNull()
    rerender(<AppliedRate from="USD" to="CUP" rate="420.0000" date="2026-12-01" today="2026-12-23" />)
    expect(screen.getByText("Antigua: hace 22 días")).toBeTruthy()
  })
})

describe("ExchangeRatePicker", () => {
  const series = [{ value: "BCC", label: "Banco Central" }]
  it("cambia la fecha y enseña la tasa que se aplica", () => {
    const onChange = vi.fn()
    render(
      <ExchangeRatePicker series={series} value={{ seriesKey: "BCC", date: "2026-12-10" }} today="2026-12-23" onChange={onChange} rate={{ from: "USD", to: "CUP", rate: "120.5", date: "2026-12-09" }} />,
    )
    expect(document.body.textContent).toContain("1 USD = 120.50 CUP")
    // Antigua respecto al día elegido, no a hoy.
    expect(screen.queryByText(/Antigua/)).toBeNull()
    fireEvent.change(screen.getByLabelText("Fecha"), { target: { value: "2026-12-02" } })
    expect(onChange).toHaveBeenCalledWith({ seriesKey: "BCC", date: "2026-12-02" })
  })
  it("sin tasa lo dice", () => {
    render(<ExchangeRatePicker series={series} value={{ seriesKey: "BCC", date: "2026-12-10" }} today="2026-12-23" onChange={vi.fn()} rate={null} />)
    expect(screen.getByText("No hay tasa para esa fecha ni para antes.")).toBeTruthy()
  })
})
