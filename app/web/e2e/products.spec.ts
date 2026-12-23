import { createRequire } from "node:module"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { consoleErrors, createRole, newPerson, OWNER_STATE, unique } from "./helpers"

// Contra la API real. Nada se borra: cada prueba usa nombres nuevos para poder repetirse sobre
// la misma base.
test.use({ storageState: OWNER_STATE })

const code = (name: string) => unique(name).replace(" ", "-").toUpperCase()
const heading = (page: Page, name: string) => page.getByRole("heading", { level: 1, name, exact: true })

async function pick(page: Page, select: string | RegExp, option: string | RegExp) {
  await page.getByRole("combobox", { name: select }).click()
  await page.getByRole("option", { name: option, exact: true }).click()
}

async function fillProduct(page: Page, { sku, name, stock }: { sku: string; name: string; stock: string }) {
  await page.getByRole("button", { name: "Nuevo producto" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("SKU").fill(sku)
  await dialog.getByLabel("Nombre").fill(name)
  await dialog.getByLabel("Existencias").fill(stock)
  return dialog
}

async function createModel(page: Page, model: string) {
  await page.goto("/products")
  await page.getByRole("tab", { name: "Marcas y modelos" }).click()
  await page.getByRole("button", { name: "Nuevo modelo" }).click()
  const dialog = page.getByRole("dialog")
  await pick(page, "Tipo de producto", "Energía")
  await pick(page, "Categoría", "Paneles solares")
  await dialog.getByLabel("Marca", { exact: true }).fill("Demo")
  await dialog.getByLabel("Modelo", { exact: true }).fill(model)
  await dialog.getByLabel("Potencia (W)").fill("550")
  await dialog.getByRole("button", { name: "Guardar" }).click()
  return dialog
}

/** Un Excel de verdad, con la librería que ya usa la API. */
async function xlsx(rows: unknown[][], header = ["Nombre", "SKU", "Stock", "Precio de compra"]) {
  const ExcelJS = createRequire(join(__dirname, "../../api/package.json"))("exceljs")
  const book = new ExcelJS.Workbook()
  book.addWorksheet("Productos").addRows([header, ...rows])
  return { name: "productos.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: Buffer.from(await book.xlsx.writeBuffer()) }
}
type UploadFile = { name: string; mimeType: string; buffer: Buffer }
/** Elige el archivo y espera a que la pantalla lo haya leído. Recién abierta, el campo aún puede no escuchar: se repite. */
async function chooseFile(page: Page, file: UploadFile) {
  await expect(async () => {
    const reading = page.getByRole("status").filter({ hasText: "Leyendo" })
    const answer = page.getByRole("table", { name: "Vista previa de la importación" }).or(page.getByRole("alert").filter({ hasText: file.name }))
    await page.locator('input[type="file"]').setInputFiles(file)
    await expect(reading.or(answer).first()).toBeVisible({ timeout: 2000 })
    await expect(reading).toHaveCount(0, { timeout: 25_000 })
    await expect(answer.first()).toBeVisible()
  }).toPass()
}

/** Nada desplaza la pantalla de lado, tampoco dentro de su zona de contenido (las tablas sí, por dentro). Al cargar, el menú aún se está plegando: se espera. */
const fits = (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() => {
        const wide: string[] = []
        for (let el = document.querySelector("h1")?.parentElement; el; el = el.parentElement) if (el.scrollWidth > el.clientWidth + 1) wide.push(el.className || el.tagName)
        return wide
      }),
    )
    .toEqual([])

test("alta, edición, archivado y vuelta de un producto", async ({ page }) => {
  const errors = consoleErrors(page)
  const model = code("SX")
  const sku = `000${code("A")}`
  await createModel(page, model)
  await expect(page.getByText("Marca y modelo creada")).toBeVisible()

  await page.goto("/products")
  const dialog = await fillProduct(page, { sku, name: "Panel de prueba", stock: "1.234" })
  await dialog.getByRole("button", { name: "Guardar" }).click()
  await expect(dialog.getByText(/se puede leer de dos maneras/)).toBeVisible()
  await dialog.getByLabel("Existencias").fill("1.2340")
  await dialog.getByRole("combobox", { name: /Marca y modelo/ }).click()
  await page.getByPlaceholder("Buscar…").fill(model)
  await page.getByRole("option", { name: new RegExp(`Demo ${model}`) }).click()
  await dialog.getByRole("button", { name: "Guardar" }).click()
  await expect(dialog).toHaveCount(0)

  await page.getByRole("searchbox", { name: /Buscar SKU/ }).fill(sku)
  const row = page.getByRole("row").filter({ hasText: sku })
  await expect(row).toContainText("1.234")
  await expect(row).toContainText("Paneles solares")
  await row.getByText("Panel de prueba").click()
  await expect(heading(page, "Panel de prueba")).toBeVisible()
  await expect(page.getByText("550 W")).toBeVisible()
  await page.getByRole("tab", { name: "Mercado" }).click()
  await expect(page.getByText("Todavía no hay precios del mercado")).toBeVisible()

  await page.getByRole("button", { name: "Editar" }).click()
  await expect(dialog.getByLabel("Existencias")).toHaveValue("1.2340")
  await dialog.getByLabel("Nombre").fill("Panel cambiado")
  await dialog.getByLabel("Existencias").fill("12,5")
  await dialog.getByRole("button", { name: "Guardar" }).click()
  await expect(heading(page, "Panel cambiado")).toBeVisible()
  await page.getByRole("tab", { name: "Datos" }).click()
  await expect(page.getByRole("tabpanel", { name: "Datos" }).getByText("12.5", { exact: true })).toBeVisible()

  await page.getByRole("button", { name: "Archivar" }).click()
  await expect(dialog).toContainText("No se borra")
  await dialog.getByRole("button", { name: "Archivar" }).click()
  await expect(page.getByText("Archivado", { exact: true })).toBeVisible()

  // El mismo SKU, en minúsculas, lleva al archivado, que se puede recuperar.
  await page.getByRole("link", { name: "Productos", exact: true }).last().click()
  await fillProduct(page, { sku: sku.toLowerCase(), name: "Otro", stock: "" })
  await dialog.getByRole("button", { name: "Guardar" }).click()
  await expect(dialog.getByRole("alert")).toContainText("Ya tienes un producto con ese SKU")
  await dialog.getByRole("link", { name: /archivado/ }).click()
  await page.getByRole("button", { name: "Recuperar" }).click()
  await expect(page.getByText("En la lista", { exact: true })).toBeVisible()
  expect(errors).toEqual([])
})

test("un modelo archivado se recupera al volver a crearlo", async ({ page }) => {
  const errors = consoleErrors(page)
  const model = code("MX")
  const dialog = await createModel(page, model)
  await expect(dialog).toHaveCount(0)
  await page.getByRole("searchbox", { name: /Buscar marca/ }).fill(model)
  await page.getByRole("button", { name: `Archivar Demo ${model}` }).click()
  await dialog.getByRole("button", { name: "Archivar" }).click()
  await expect(page.getByText("No hay marcas y modelos con esos filtros.")).toBeVisible()
  await createModel(page, model)
  await dialog.getByRole("button", { name: "Recuperar" }).click()
  await expect(dialog).toHaveCount(0)
  await page.getByRole("searchbox", { name: /Buscar marca/ }).fill(model)
  await expect(page.getByRole("button", { name: `Editar Demo ${model}` })).toBeVisible()
  expect(errors).toEqual([])
})

test("categorías: crear, crear dentro, cambiar el nombre y archivar", async ({ page }) => {
  const errors = consoleErrors(page)
  const [parent, child, renamed] = [unique("Cables"), unique("Finos"), unique("Gruesos")]
  await page.goto("/products/categories")
  await pick(page, "Tipo de producto", "Materiales eléctricos")
  const dialog = page.getByRole("dialog")
  await page.getByRole("button", { name: "Nueva categoría" }).click()
  await dialog.getByLabel("Nombre").fill(parent)
  await dialog.getByRole("button", { name: "Crear" }).click()
  await page.getByRole("button", { name: `Añadir una categoría dentro de ${parent}` }).click()
  await dialog.getByLabel("Nombre").fill(child)
  await dialog.getByRole("button", { name: "Crear" }).click()
  await page.getByRole("button", { name: `Cambiar el nombre de ${child}` }).click()
  await dialog.getByLabel("Nombre").fill(renamed)
  await dialog.getByRole("button", { name: "Guardar" }).click()
  await page.getByRole("button", { name: `Archivar ${parent}` }).click()
  await expect(dialog).toContainText(`También se archivará lo que tiene dentro: ${renamed}`)
  await dialog.getByRole("button", { name: "Archivar" }).click()
  await expect(page.getByRole("cell", { name: parent })).toHaveCount(0)
  await expect(page.getByRole("cell", { name: renamed })).toHaveCount(0)
  expect(errors).toEqual([])
})

test("importar: cada fila con su motivo, un doble clic importa una vez y repetir no cambia nada", async ({ page }) => {
  const errors = consoleErrors(page)
  const [first, second] = [`00${code("I")}`, `00${code("I")}`]
  const name = unique("Importado")
  await page.goto("/products/import")
  await expect(page.getByText(/Los productos que ya tienes se omiten: su nombre y sus existencias no cambian/)).toBeVisible()
  const table = page.getByRole("table", { name: "Vista previa de la importación" })
  const row = (text: string) => table.getByRole("row").filter({ hasText: text })
  await chooseFile(page, await xlsx([[name, first, 4.5, 987654], ["Sin código", "", 1, 1], ["Dudoso", second, "1.234", 1]]))
  await expect(row(first)).toContainText("Nuevo")
  await expect(row("Sin código")).toContainText("Falta el SKU")
  await expect(row(second)).toContainText("ambiguo")
  await expect(page.getByText("987654")).toHaveCount(0)
  let commits = 0
  page.on("request", (r) => {
    if (r.method() === "POST" && r.headers()["next-action"]) commits++
  })
  await page.getByRole("button", { name: "Importar 1 producto nuevo" }).dblclick()
  const result = page.getByRole("status", { name: "Resultado de la importación" })
  await expect(result).toContainText("Productos creados1")
  await expect(result).toContainText("Con errores, sin importar2")
  expect(commits).toBe(1)

  // Con otras existencias: se omite y siguen siendo 4.5.
  await chooseFile(page, await xlsx([[name, first.toLowerCase(), 99, 1], [name, second, 2, 1]]))
  await expect(row(first.toLowerCase())).toContainText("sus existencias no cambian")
  await page.getByRole("button", { name: "Importar 1 producto nuevo" }).click()
  await expect(result).toContainText("Ya estaban, sin cambios1")
  await page.getByRole("link", { name: "Ver los productos" }).click()
  await page.getByRole("searchbox", { name: /Buscar SKU/ }).fill(first)
  await expect(page.getByRole("row").filter({ hasText: first })).toContainText("4.5")
  expect(errors).toEqual([])
})

test("importar: el catálogo cambia entre la vista previa y la confirmación", async ({ page, context }) => {
  const sku = code("C")
  await page.goto("/products/import")
  await chooseFile(page, await xlsx([["Con prisa", sku, 1, 1]]))
  const button = page.getByRole("button", { name: "Importar 1 producto nuevo" })
  await expect(button).toBeVisible()
  const other = await context.newPage()
  await other.goto("/products")
  const dialog = await fillProduct(other, { sku, name: "Llegó antes", stock: "3" })
  await dialog.getByRole("button", { name: "Guardar" }).click()
  await expect(dialog).toHaveCount(0)
  await button.click()
  await expect(page.getByRole("alert").filter({ hasText: "no se importó nada" })).toBeVisible()

  // Una vista previa nueva, en otra pestaña, deja sin valor a la anterior.
  await chooseFile(page, await xlsx([["Vieja", code("V"), 1, 1]]))
  await expect(button).toBeVisible()
  await other.goto("/products/import")
  await chooseFile(other, await xlsx([["Nueva", code("V"), 1, 1]]))
  await expect(other.getByRole("button", { name: "Importar 1 producto nuevo" })).toBeVisible()
  await button.click()
  await expect(page.getByRole("alert").filter({ hasText: "ya no vale" })).toBeVisible()
})

test("un archivo de más de 1 MB llega entero; los que no valen dicen por qué", async ({ page }) => {
  await page.goto("/products/import")
  // Texto que no se comprime: el archivo pesa de verdad.
  const { randomBytes } = await import("node:crypto")
  const prefix = code("G")
  const big = await xlsx(Array.from({ length: 2500 }, (_, i) => [`Producto ${i}`, `${prefix}-${i}`, i, 1, randomBytes(450).toString("base64")]), ["Nombre", "SKU", "Stock", "Precio", "Nota"])
  expect(big.buffer.length).toBeGreaterThan(1_000_000)
  await chooseFile(page, big)
  await expect(page.getByText("2500 productos nuevos", { exact: true })).toBeVisible({ timeout: 30_000 })

  const problem = page.getByRole("alert").filter({ hasText: /\.(xlsx|csv)/ })
  await chooseFile(page, { ...big, buffer: Buffer.from("no es un Excel") })
  await expect(problem).toContainText("No se pudo abrir el archivo")
  await expect(page.getByRole("table")).toHaveCount(0)
  await chooseFile(page, await xlsx([["x", "y"]], ["Columna A", "Columna B"]))
  await expect(problem).toContainText("No encontramos la fila de títulos")
  await chooseFile(page, { ...big, buffer: Buffer.alloc(5 * 1024 * 1024 + 1) })
  await expect(problem).toContainText("pasa de 5 MB")
  await chooseFile(page, { name: "productos.csv", mimeType: "text/csv", buffer: Buffer.from("a") })
  await expect(problem).toContainText("guárdalo como .xlsx")
})

test("Compras crea categorías y modelos, pero no los cambia ni los archiva", async ({ page, browser }) => {
  const buyer = await newPerson(browser, page, "Compras")
  const errors = consoleErrors(buyer.page)
  const name = unique("De Compras")
  await buyer.page.goto("/products/categories")
  await buyer.page.getByRole("button", { name: "Nueva categoría" }).click()
  await buyer.page.getByRole("dialog").getByLabel("Nombre").fill(name)
  await buyer.page.getByRole("dialog").getByRole("button", { name: "Crear" }).click()
  await expect(buyer.page.getByRole("cell", { name, exact: true })).toBeVisible()
  await expect(buyer.page.getByRole("button", { name: /^(Cambiar|Archivar)/ })).toHaveCount(0)

  const model = code("CX")
  await createModel(buyer.page, model)
  await buyer.page.getByRole("searchbox", { name: /Buscar marca/ }).fill(model)
  await expect(buyer.page.getByRole("cell", { name: model })).toBeVisible()
  await expect(buyer.page.getByRole("button", { name: /^(Editar|Archivar)/ })).toHaveCount(0)
  expect(errors).toEqual([])

  // La API tampoco la deja, aunque la pantalla se quedara abierta con los botones de antes: se
  // repite, con su sesión, la petición con la que el Dueño cambia ese nombre.
  await page.goto("/products/categories")
  await page.getByRole("button", { name: `Cambiar el nombre de ${name}` }).click()
  await page.getByRole("dialog").getByLabel("Nombre").fill(`${name} bis`)
  const sent = page.waitForRequest((r) => r.method() === "POST" && Boolean(r.headers()["next-action"]))
  await page.getByRole("dialog").getByRole("button", { name: "Guardar" }).click()
  const request = await sent
  await expect(page.getByRole("cell", { name: `${name} bis`, exact: true })).toBeVisible()
  const { "next-action": action, "content-type": type, accept } = request.headers()
  const denied = await buyer.context.request.post("/products/categories", {
    headers: { "next-action": action, "content-type": type, accept, origin: new URL(page.url()).origin },
    data: request.postData()!.replace(`${name} bis`, `${name} no`),
  })
  expect(await denied.text()).toContain("No tienes permiso para hacer esto")
  await page.reload()
  await expect(page.getByRole("cell", { name: `${name} bis`, exact: true })).toBeVisible()
  await buyer.context.close()
})

test("con solo catalogo.ver se mira y no se toca, y sin él no se entra", async ({ page, browser }) => {
  const reader = await newPerson(browser, page, await createRole(page, ["Productos: Ver"]))
  await reader.page.goto("/products")
  await expect(heading(reader.page, "Productos")).toBeVisible()
  await expect(reader.page.getByRole("button", { name: "Nuevo producto" })).toHaveCount(0)
  await expect(reader.page.getByRole("link", { name: "Importar Excel" })).toHaveCount(0)
  await reader.page.goto("/products/import")
  await expect(reader.page.getByText("No tienes permiso para ver esto")).toBeVisible()
  // La API lo comprueba aunque alguien se salte la pantalla.
  const { name, mimeType, buffer } = await xlsx([["x", code("N"), 1, 1]])
  const res = await reader.context.request.post("/api/products/import", { headers: { origin: new URL(reader.page.url()).origin }, multipart: { file: { name, mimeType, buffer } } })
  expect(res.status()).toBe(403)
  await reader.context.close()

  const outsider = await newPerson(browser, page, await createRole(page, ["Usuarios: Ver"]))
  for (const path of ["/products", "/products/categories", "/products/3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22"]) {
    await outsider.page.goto(path)
    await expect(outsider.page.getByText("No tienes permiso para ver esto"), path).toBeVisible()
  }
  await outsider.context.close()
})

test("en un móvil nada se sale de la pantalla y se puede crear un producto con el teclado", async ({ page }) => {
  const errors = consoleErrors(page)
  await page.setViewportSize({ width: 375, height: 720 })
  await page.goto("/products")
  await expect(page.getByRole("table")).toBeVisible()
  await fits(page)
  const sku = code("T")
  await page.getByRole("button", { name: "Nuevo producto" }).focus()
  await page.keyboard.press("Enter")
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("SKU").focus()
  await page.keyboard.type(sku)
  await page.keyboard.press("Tab")
  await page.keyboard.type("Con teclado")
  await page.keyboard.press("Tab")
  await page.keyboard.type("7")
  await page.keyboard.press("Tab")
  await page.keyboard.press("Enter")
  await expect(page.getByPlaceholder("Buscar…")).toBeFocused()
  await expect(page.getByRole("option").first()).toBeVisible()
  const list = (await page.getByPlaceholder("Buscar…").boundingBox())!
  expect(list.x + list.width).toBeLessThanOrEqual(375)
  await page.keyboard.press("Enter")
  await expect(dialog.locator("#product-model")).not.toContainText("Sin marca y modelo")
  await dialog.getByRole("button", { name: "Guardar" }).press("Enter")
  await expect(dialog).toHaveCount(0)
  await page.getByRole("searchbox", { name: /Buscar SKU/ }).fill(sku)
  await page.getByRole("row", { name: new RegExp(sku) }).press("Enter")
  await expect(heading(page, "Con teclado")).toBeVisible()
  await fits(page)
  for (const path of ["/products/categories", "/products/import"]) {
    await page.goto(path)
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
    await fits(page)
  }
  await chooseFile(page, await xlsx([["Un nombre bastante largo para una pantalla pequeña", code("L"), 1, 1]]))
  await expect(page.getByRole("button", { name: "Importar 1 producto nuevo" })).toBeVisible()
  await fits(page)
  expect(errors).toEqual([])
})
