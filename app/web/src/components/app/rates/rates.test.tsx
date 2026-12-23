import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { PermissionsProvider } from "@/components/ds/permissions/permissions"
import { pickOption } from "@/components/ds/forms/pick-option.test-data"
import { ratesHelp } from "@/lib/help/content/rates"

const actions = vi.hoisted(() => ({ getRatesSetup: vi.fn(), listRates: vi.fn(), createRate: vi.fn(), updateRate: vi.fn(), setRateUsage: vi.fn(), convertAmount: vi.fn() }))
vi.mock("@/server-actions/rates", () => actions)
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }))
vi.mock("sonner", () => ({ toast }))

const { RatesScreen } = await import("./rates-screen")
const { RateUsageScreen } = await import("./rate-usage-screen")

const ok = <T,>(data: T) => ({ data, error: null })
const fail = (error: string, code: string, status = 409) => ({ data: null, error, code, status, fieldErrors: {} })
const SERIES = [
  { key: "BCC", name: "Banco Central" },
  { key: "ELTOQUE", name: "elTOQUE" },
]
const usage = (over: Record<string, object> = {}) =>
  ["IMPORTACION", "VENTAS", "MERCADO"].map((u) => ({ usage: u, seriesKey: null, seriesName: null, current: null, ...over[u] }))
const NEW_RATE = { id: "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22", seriesKey: "ELTOQUE", from: "USD", to: "CUP", rate: "1234.0000", date: "2026-12-20" }

const VER = ["tasas.ver"]
const EDITAR = ["tasas.ver", "tasas.editar"]
const show = (ui: React.ReactNode, permissions = EDITAR) => render(<PermissionsProvider permissions={permissions}>{ui}</PermissionsProvider>)

beforeEach(() => {
  actions.getRatesSetup.mockResolvedValue(ok({ series: SERIES, usage: usage(), today: "2026-12-23" }))
  actions.listRates.mockResolvedValue(ok({ items: [NEW_RATE], total: 1, page: 1, pageSize: 25 }))
})
afterEach(() => {
  cleanup()
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

describe("pantalla de tasas", () => {
  it("cada tasa se lee «1 USD = … CUP», con su fecha y su serie", async () => {
    show(<RatesScreen />)
    const row = (await screen.findByText("1 USD = 1,234.00 CUP")).closest("tr")!
    expect(within(row).getByText("20 dic 2026")).toBeTruthy()
    await waitFor(() => expect(within(row).getByText("elTOQUE")).toBeTruthy())
  })

  it("sin ninguna serie elegida lo dice, y lleva a elegirla", async () => {
    show(<RatesScreen />)
    expect(await screen.findByText(/Falta elegir la tasa de Importación, Ventas y Mercado/)).toBeTruthy()
    expect(screen.getByText(/no se pueden pasar a USD/)).toBeTruthy()
    expect(screen.getByRole("link", { name: "Elegir qué tasa se usa" }).getAttribute("href")).toBe("/rates/usage")
  })

  it("enseña la tasa que se aplica hoy y avisa si es antigua", async () => {
    const using = (date: string) => ({ seriesKey: "BCC", seriesName: "Banco Central", current: { rate: "120.0000", date } })
    actions.getRatesSetup.mockResolvedValue(ok({ series: SERIES, usage: usage({ IMPORTACION: using("2026-12-01"), VENTAS: using("2026-12-22"), MERCADO: using("2026-12-22") }), today: "2026-12-23" }))
    show(<RatesScreen />)
    expect(await screen.findByText("Antigua: hace 22 días")).toBeTruthy()
    expect(screen.getAllByText("1 USD = 120.00 CUP")).toHaveLength(3)
    expect(screen.queryByText(/Falta (elegir )?la tasa/)).toBeNull()
  })

  it("con tasas.ver solo se mira", async () => {
    show(<RatesScreen />, VER)
    await screen.findByText("1 USD = 1,234.00 CUP")
    expect(screen.queryByRole("button", { name: /Nueva tasa|Importar|Corregir/ })).toBeNull()
    expect(await screen.findByRole("link", { name: "Ver qué tasa se usa" })).toBeTruthy()
  })

  it("alta: el CUP no se ofrece como origen y lo ambiguo no se guarda", async () => {
    actions.createRate.mockResolvedValue(ok(NEW_RATE))
    show(<RatesScreen />)
    await waitFor(() => expect(screen.getByRole("button", { name: "Nueva tasa" }).hasAttribute("disabled")).toBe(false))
    fireEvent.click(screen.getByRole("button", { name: "Nueva tasa" }))
    const dialog = await screen.findByRole("dialog")
    fireEvent.click(within(dialog).getByRole("combobox", { name: "Moneda" }))
    expect((await screen.findAllByRole("option")).map((o) => o.textContent)).toEqual(["USD", "EUR", "MLC"])
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    await waitFor(() => expect(screen.queryByRole("option")).toBeNull())
    await pickOption("Serie", "elTOQUE")
    const rate = within(dialog).getByLabelText("Cuántos CUP vale 1 USD")
    fireEvent.change(rate, { target: { value: "1.234" } })
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Guardar" })))
    expect(within(dialog).getByRole("alert").textContent).toContain("dos maneras")
    expect(actions.createRate).not.toHaveBeenCalled()
    fireEvent.change(rate, { target: { value: "420,5" } })
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Guardar" })))
    expect(actions.createRate).toHaveBeenCalledWith({ seriesKey: "ELTOQUE", from: "USD", date: "2026-12-23", rate: "420.5" })
    await waitFor(() => expect(actions.listRates).toHaveBeenCalledTimes(2))
  })

  it("corregir: parte de la tasa guardada y, si la API no deja, dice por qué", async () => {
    actions.updateRate.mockResolvedValue(fail("Las tasas solo las carga la empresa principal.", "FX_PRINCIPAL_ONLY", 403))
    show(<RatesScreen />)
    fireEvent.click(await screen.findByRole("button", { name: "Corregir la tasa de USD del 20 dic 2026" }))
    const dialog = await screen.findByRole("dialog")
    expect((within(dialog).getByLabelText("Cuántos CUP vale 1 USD") as HTMLInputElement).value).toBe("1,234.00")
    await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Guardar" })))
    expect(actions.updateRate).toHaveBeenCalledWith(NEW_RATE.id, "1234")
    expect(within(dialog).getByRole("alert").textContent).toContain("empresa principal")
  })

  it("filtrar por serie pide otra vez desde la primera página", async () => {
    show(<RatesScreen />)
    await screen.findByText("1 USD = 1,234.00 CUP")
    await pickOption(/^Serie/, "Banco Central")
    await waitFor(() => expect(actions.listRates).toHaveBeenLastCalledWith({ page: 1, pageSize: 25, series: "BCC" }))
  })

  it("si no se pueden cargar las series, se dice y se puede reintentar", async () => {
    actions.getRatesSetup.mockResolvedValue(fail("No responde", "X", 502))
    show(<RatesScreen />)
    expect(await screen.findByText("No responde")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeTruthy()
  })
})

describe("importar tasas", () => {
  const rows = [
    { line: 2, date: "2026-12-21", from: "USD", to: "CUP", rate: "430", status: "NUEVA", storedRate: null, errorCode: null, error: null },
    { line: 3, date: "2026-12-20", from: "USD", to: "CUP", rate: "425", status: "EXISTE", storedRate: "1234.0000", errorCode: null, error: null },
    { line: 4, date: "2026-12-19", from: "CUP", to: "USD", rate: "0.0024", status: "ERROR", storedRate: null, errorCode: "FX_CUP_ORIGIN", error: "x" },
  ]

  it("primero enseña qué pasará con cada fila; un doble clic importa una vez", async () => {
    const sent: { dryRun: boolean; seriesKey: string }[] = []
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body))
      sent.push(body)
      return Response.json({ dryRun: body.dryRun, rows, created: body.dryRun ? 0 : 1, skipped: 1, errors: 1 }, { status: 201 })
    })
    show(<RatesScreen />)
    await waitFor(() => expect(screen.getByRole("button", { name: "Importar" }).hasAttribute("disabled")).toBe(false))
    fireEvent.click(screen.getByRole("button", { name: "Importar" }))
    const dialog = await screen.findByRole("dialog")
    expect(dialog.textContent).toContain("los decimales van con punto")
    expect(dialog.textContent).toContain("las celdas combinadas solo valen en la primera fila")
    // Sin serie no hay dónde guardar: todavía no se puede subir nada.
    expect(document.querySelector('input[type="file"]')).toBeNull()
    await pickOption("Serie", "elTOQUE")
    await act(async () => fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [new File(["x"], "t.csv")] } }))
    expect(await within(dialog).findByText(/Está guardada con otra tasa: 1,234.00/)).toBeTruthy()
    expect(within(dialog).getByText(/Está al revés/)).toBeTruthy()
    expect(sent).toMatchObject([{ dryRun: true, seriesKey: "ELTOQUE", format: "csv", content: "x" }])
    const button = within(dialog).getByRole("button", { name: "Importar 1 nueva" })
    await act(async () => {
      button.click()
      button.click()
    })
    expect(sent.map((s) => s.dryRun)).toEqual([true, false])
    expect(toast.success).toHaveBeenCalledWith("1 tasa importada en elTOQUE")
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })
})

describe("qué tasa se usa", () => {
  it("se elige una serie para cada fin", async () => {
    actions.setRateUsage.mockResolvedValue(ok({}))
    show(<RateUsageScreen />)
    expect(await screen.findAllByText("Sin elegir")).toHaveLength(3)
    await pickOption("Serie para Mercado", "elTOQUE")
    expect(actions.setRateUsage).toHaveBeenCalledWith("MERCADO", "ELTOQUE")
    await waitFor(() => expect(actions.getRatesSetup).toHaveBeenCalledTimes(2))
  })

  it("con tasas.ver se ve cuál es, sin poder cambiarla", async () => {
    actions.getRatesSetup.mockResolvedValue(ok({ series: SERIES, usage: usage({ VENTAS: { seriesKey: "BCC", seriesName: "Banco Central" }, MERCADO: { seriesKey: "VIEJA", seriesName: "Serie vieja" } }), today: "2026-12-23" }))
    show(<RateUsageScreen />, VER)
    expect(await screen.findByText("Banco Central", { selector: "p" })).toBeTruthy()
    expect(screen.queryByRole("combobox", { name: /Serie para/ })).toBeNull()
    expect(screen.getByText(/no tiene ninguna tasa del USD/)).toBeTruthy()
    expect(screen.getByText(/ya no se usa/)).toBeTruthy()
  })

  it("la prueba de conversión dice con qué tasa y de qué día", async () => {
    actions.convertAmount.mockResolvedValue(ok({ amount: "0.2381", rate: "0.0023809524", rateDate: "2026-12-01", seriesKey: "BCC", inverse: true }))
    show(<RateUsageScreen />)
    fireEvent.click(await screen.findByRole("tab", { name: "Probar" }))
    await screen.findByRole("combobox", { name: "Serie" })
    await pickOption("Serie", "Banco Central")
    fireEvent.change(screen.getByLabelText("Importe"), { target: { value: "100 CUP" } })
    await pickOption("Pasar a", "USD")
    await waitFor(() => expect(actions.convertAmount).toHaveBeenLastCalledWith({ amount: "100", from: "CUP", to: "USD", date: "2026-12-23", series: "BCC" }))
    expect(await screen.findByText("0.2381 USD")).toBeTruthy()
    expect(screen.getByText("Antigua: hace 22 días")).toBeTruthy()
  })
})

it("la ayuda avisa de lo que hace fallar una importación", () => {
  const help = JSON.stringify(ratesHelp)
  expect(help).toContain("los decimales van con punto")
  expect(help).toContain("celdas combinadas solo valen en la primera fila")
})
