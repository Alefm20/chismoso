import { createRequire } from "node:module"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { consoleErrors, createRole, newPerson, OWNER_STATE } from "./helpers"

// Contra la API real. Las tasas no se pueden borrar: cada vez se usan días al azar de años
// pasados, en la serie Manual, para poder repetir las pruebas sobre la misma base.
test.use({ storageState: OWNER_STATE })

const SERIES = "Manual (introducida por el tenant)"
const firstDay = Date.UTC(2001, 0, 1) + Math.floor(Math.random() * 6500) * 86_400_000
let used = 0
const day = () => new Date(firstDay + used++ * 86_400_000).toISOString().slice(0, 10)
const shown = (d: string) => new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${d}T12:00:00Z`)).replace(/\./g, "")

async function pick(page: Page, select: string, option: string) {
  await page.getByRole("combobox", { name: select, exact: true }).click()
  await page.getByRole("option", { name: option, exact: true }).click()
}

async function onlyDay(page: Page, d: string) {
  await page.getByRole("button", { name: /Más filtros/ }).click()
  await page.getByLabel("Desde").fill(d)
  await page.getByLabel("Hasta").fill(d)
  await page.keyboard.press("Escape")
}

async function add(page: Page, d: string, rate: string) {
  await page.getByRole("button", { name: "Nueva tasa" }).click()
  const dialog = page.getByRole("dialog")
  await pick(page, "Serie", SERIES)
  await dialog.getByLabel("Fecha").fill(d)
  await dialog.getByLabel("Cuántos CUP vale 1 USD").fill(rate)
  await dialog.getByRole("button", { name: "Guardar" }).click()
  return dialog
}

async function openImport(page: Page) {
  await page.getByRole("button", { name: "Importar" }).click()
  await pick(page, "Serie", SERIES)
  return page.getByRole("dialog")
}

const csv = (rows: string[]) => ({ name: "tasas.csv", mimeType: "text/csv", buffer: Buffer.from(`fecha,desde,hasta,tasa\n${rows.join("\n")}\n`) })

/** Un Excel de verdad, con la librería que ya usa la API. */
async function xlsx(rows: unknown[][]) {
  const ExcelJS = createRequire(join(__dirname, "../../api/package.json"))("exceljs")
  const book = new ExcelJS.Workbook()
  book.addWorksheet("Tasas").addRows([["fecha", "desde", "hasta", "tasa"], ...rows])
  return { name: "tasas.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await book.xlsx.writeBuffer()) }
}

test("alta y corrección: lo ambiguo no entra, y no se repite un día", async ({ page }) => {
  const errors = consoleErrors(page)
  const d = day()
  await page.goto("/rates")
  const dialog = await add(page, d, "1.234")
  await expect(dialog.getByText(/se puede leer de dos maneras/)).toBeVisible()
  await dialog.getByLabel("Cuántos CUP vale 1 USD").fill("1.234,5")
  await dialog.getByRole("button", { name: "Guardar" }).click()
  await expect(dialog).toHaveCount(0)

  await onlyDay(page, d)
  const row = page.getByRole("row").filter({ hasText: shown(d) })
  await expect(row).toContainText("1 USD = 1,234.50 CUP")
  await row.getByRole("button", { name: /^Corregir/ }).click()
  await page.getByLabel("Cuántos CUP vale 1 USD").fill("420.1234")
  await page.getByRole("button", { name: "Guardar" }).click()
  await expect(row).toContainText("1 USD = 420.1234 CUP")

  const again = await add(page, d, "500")
  await expect(again.getByText(/Ya hay una tasa de esa moneda para ese día/)).toBeVisible()
  expect(errors).toEqual([])
})

test("importar un CSV: estado de cada fila, y un doble clic guarda una vez", async ({ page }) => {
  const errors = consoleErrors(page)
  const [exists, fresh, split, reversed] = [day(), day(), day(), day()]
  await page.goto("/rates")
  await add(page, exists, "400")
  await expect(page.getByRole("dialog")).toHaveCount(0)

  const dialog = await openImport(page)
  const sent: boolean[] = []
  page.on("request", (r) => {
    if (r.url().endsWith("/api/rates/import")) sent.push(r.postDataJSON().dryRun)
  })
  await page.locator('input[type="file"]').setInputFiles(csv([`${exists},USD,CUP,401`, `${fresh},USD,CUP,410.5`, `${split},USD,CUP,410,5`, `${reversed},CUP,USD,0.0024`]))
  await expect(dialog.getByRole("row").filter({ hasText: shown(exists) })).toContainText("Está guardada con otra tasa: 400.00")
  await expect(dialog.getByRole("row").filter({ hasText: shown(fresh) })).toContainText("Nueva")
  await expect(dialog.getByRole("row").filter({ hasText: shown(split) })).toContainText("partida por su coma")
  await expect(dialog.getByRole("row").filter({ hasText: shown(reversed) })).toContainText("Está al revés")
  await dialog.getByRole("button", { name: "Importar 1 nueva" }).dblclick()
  await expect(page.getByText("1 tasa importada en", { exact: false })).toBeVisible()
  await expect(dialog).toHaveCount(0)
  expect(sent).toEqual([true, false])

  await onlyDay(page, exists)
  await expect(page.getByRole("row").filter({ hasText: shown(exists) })).toContainText("400.00")
  expect(errors).toEqual([])
})

test("importar un Excel: números y fechas de verdad; el texto ambiguo se rechaza", async ({ page }) => {
  const errors = consoleErrors(page)
  const [number, ambiguous] = [day(), day()]
  await page.goto("/rates")
  const dialog = await openImport(page)
  await page.locator('input[type="file"]').setInputFiles(await xlsx([[new Date(`${number}T00:00:00Z`), "EUR", "CUP", 455.25], [ambiguous, "EUR", "CUP", "1.234"]]))
  await expect(dialog.getByRole("row").filter({ hasText: shown(number) })).toContainText("1 EUR = 455.25 CUP")
  await expect(dialog.getByRole("row").filter({ hasText: shown(ambiguous) })).toContainText("miles o decimales")
  await dialog.getByRole("button", { name: "Importar 1 nueva" }).click()
  await expect(dialog).toHaveCount(0)
  await onlyDay(page, number)
  await expect(page.getByRole("row").filter({ hasText: shown(number) })).toContainText("1 EUR = 455.25 CUP")
  expect(errors).toEqual([])
})

test("un archivo de más de 1 MB llega entero; uno que no se puede leer dice por qué", async ({ page }) => {
  await page.goto("/rates")
  const dialog = await openImport(page)
  const d = day()
  const rows = Array.from({ length: 4000 }, () => `${d},USD,CUP,400,${"n".repeat(300)}`)
  const big = Buffer.from(`fecha,desde,hasta,tasa,nota\n${rows.join("\n")}\n`)
  expect(big.length).toBeGreaterThan(1_200_000)
  await page.locator('input[type="file"]').setInputFiles({ name: "grande.csv", mimeType: "text/csv", buffer: big })
  await expect(dialog.getByText("3999 con errores")).toBeVisible()
  await page.locator('input[type="file"]').setInputFiles({ name: "falso.xlsx", mimeType: "", buffer: Buffer.from("no es un Excel") })
  await expect(dialog.getByRole("alert")).toContainText("No se pudo abrir el archivo")
  await expect(dialog.getByRole("table")).toHaveCount(0)
})

test("elegir la serie de un fin y probar una conversión", async ({ page }) => {
  const errors = consoleErrors(page)
  const d = day()
  await page.goto("/rates")
  await add(page, d, "400")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await page.getByRole("link", { name: "Elegir qué tasa se usa" }).click()
  await expect(page).toHaveURL(/\/rates\/usage$/)
  await pick(page, "Serie para Mercado", SERIES)
  await expect(page.getByText(`Mercado usará ${SERIES}`)).toBeVisible()
  await page.reload()
  await expect(page.getByRole("combobox", { name: "Serie para Mercado" })).toContainText(SERIES)

  await page.getByRole("tab", { name: "Probar" }).click()
  await pick(page, "Serie", SERIES)
  await page.getByLabel("Fecha", { exact: true }).fill(d)
  await page.getByLabel("Importe", { exact: true }).fill("1.000,50 CUP")
  await pick(page, "Pasar a", "USD")
  await expect(page.getByText("2.5013 USD")).toBeVisible()
  await expect(page.getByText(`Del ${shown(d)}`)).toBeVisible()
  expect(errors).toEqual([])
})

test("con solo tasas.ver se mira y no se toca, y sin él no se entra", async ({ page, browser }) => {
  const reader = await newPerson(browser, page, await createRole(page, ["Tasas: Ver"]))
  await reader.page.goto("/rates")
  await expect(reader.page.getByRole("heading", { level: 1, name: "Tasas de cambio" })).toBeVisible()
  await expect(reader.page.getByRole("link", { name: "Ver qué tasa se usa" })).toBeVisible()
  await expect(reader.page.getByRole("button", { name: /Nueva tasa|Importar|^Corregir/ })).toHaveCount(0)
  // La API lo comprueba aunque alguien se salte la pantalla.
  const res = await reader.context.request.post("/api/rates/import", {
    headers: { origin: new URL(reader.page.url()).origin },
    data: { seriesKey: "MANUAL", format: "csv", content: `fecha,desde,hasta,tasa\n${day()},USD,CUP,1`, dryRun: false },
  })
  expect(res.status()).toBe(403)
  await reader.page.goto("/rates/usage")
  await expect(reader.page.getByText("Para comparar los precios de la competencia.")).toBeVisible()
  await expect(reader.page.getByRole("combobox")).toHaveCount(0)
  await reader.context.close()

  const outsider = await newPerson(browser, page, await createRole(page, ["Usuarios: Ver"]))
  await outsider.page.goto("/rates")
  await expect(outsider.page.getByText("No tienes permiso", { exact: false }).first()).toBeVisible()
  await expect(outsider.page.getByRole("table")).toHaveCount(0)
  await outsider.context.close()
})

test("en un móvil nada se sale de la pantalla y se puede cargar una tasa con el teclado", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 720 })
  // Nada desplaza la pantalla de lado, tampoco dentro de su zona de contenido (las tablas sí, por dentro).
  const fits = async () =>
    expect(
      await page.evaluate(() => {
        const wide: string[] = []
        for (let el = document.querySelector("h1")?.parentElement; el; el = el.parentElement) if (el.scrollWidth > el.clientWidth + 1) wide.push(el.className || el.tagName)
        return wide
      }),
    ).toEqual([])
  await page.goto("/rates")
  await expect(page.getByRole("table")).toBeVisible()
  await fits()
  const d = day()
  await page.getByRole("button", { name: "Nueva tasa" }).focus()
  await page.keyboard.press("Enter")
  await pick(page, "Serie", SERIES)
  await page.getByLabel("Fecha", { exact: true }).fill(d)
  await page.getByLabel("Cuántos CUP vale 1 USD").focus()
  await page.keyboard.type("333")
  await page.keyboard.press("Enter")
  await expect(page.getByRole("dialog")).toHaveCount(0)
  const dialog = await openImport(page)
  await page.locator('input[type="file"]').setInputFiles(csv([`${d},USD,CUP,334`]))
  await expect(dialog.getByText("Ya existe", { exact: true })).toBeVisible()
  const box = (await dialog.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.x + box.width).toBeLessThanOrEqual(375)
  await page.goto("/rates/usage")
  await expect(page.getByRole("combobox", { name: "Serie para Ventas" })).toBeVisible()
  await fits()
  await page.getByRole("tab", { name: "Probar" }).click()
  await expect(page.getByLabel("Importe", { exact: true })).toBeVisible()
  // El nombre largo de una serie no empuja el campo fuera de su tarjeta.
  await pick(page, "Serie", SERIES)
  const [series, amount] = [await page.getByRole("combobox", { name: "Serie", exact: true }).boundingBox(), await page.getByRole("combobox", { name: "Pasar a" }).boundingBox()]
  expect(series!.width).toBe(amount!.width)
  await fits()
})
