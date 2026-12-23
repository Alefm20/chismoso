import { expect, test, type Page } from "@playwright/test"
import { planStatus, proposalInChat, timesConfirmed } from "./assistant-data"
import { account, consoleErrors, login, newPerson, OWNER_STATE, unique } from "./helpers"

// Contra la API real. El modelo no se llama: CLAUDE_BIN es un doble que contesta un texto fijo
// y, si el mensaje dice «espera», se queda a medias. La persona de `page` es el Dueño.
test.use({ storageState: OWNER_STATE })
test.setTimeout(90_000)

const box = (page: Page) => page.getByRole("textbox", { name: "Mensaje para el asistente" })
const card = (page: Page, summary: string) => page.getByRole("listitem").filter({ hasText: summary })
/** Lo que el navegador anota solo por recibir un 401, 403 o 404, que aquí se provocan. */
const unexpected = (errors: string[]) => errors.filter((e) => !/Failed to load resource.*\b(401|403|404)\b/.test(e))

async function openChat(page: Page, title: string) {
  await page.goto("/assistant")
  await page.getByRole("button", { name: title, exact: true }).first().click()
  await expect(page.getByText("Te lo propongo.")).toBeVisible()
}
const inbox = (page: Page) => page.goto("/agent?tab=approvals")

test("Ventas pide y no puede confirmar; el Dueño confirma sin ver la conversación; Ventas se entera sola", async ({ page, browser }) => {
  const errors = consoleErrors(page)
  const vera = await newPerson(browser, page, "Ventas")
  const theirs = consoleErrors(vera.page)
  const p = proposalInChat(vera, unique("Plan"))

  await openChat(vera.page, p.chat)
  const mine = card(vera.page, p.summary)
  await expect(mine.getByRole("status")).toContainText("Espera a quien aprueba")
  await expect(mine.getByRole("button", { name: "Confirmar" })).toHaveCount(0)
  await vera.page.screenshot({ path: "test-results/s5c-ventas-espera.png" })

  await inbox(page)
  await expect(page.getByRole("heading", { name: "Esperan tu decisión" })).toBeVisible()
  await expect(page.getByText("La conversación es privada", { exact: false })).toBeVisible()
  const theirCard = card(page, p.summary)
  await expect(theirCard).toContainText(`La pidió ${vera.name}`)
  await page.screenshot({ path: "test-results/s5c-bandeja.png", fullPage: true })
  await expect(page.getByText("Secreto de quien pregunta")).toHaveCount(0)
  expect((await page.request.get(`/api/assistant/proposals/${p.proposal}`)).ok()).toBe(true)
  expect(await (await page.request.get(`/api/assistant/proposals/${p.proposal}`)).json()).toMatchObject({ sessionId: null, mine: false })

  await theirCard.getByRole("button", { name: "Confirmar" }).dblclick()
  await expect(theirCard.getByRole("status")).toHaveText("Hecho")
  expect(planStatus(p.plan)).toBe("CANCELLED")
  expect(timesConfirmed(p.proposal)).toBe(1)

  await expect(mine.getByRole("status")).toContainText("Hecho. La confirmó", { timeout: 20_000 })
  await vera.page.screenshot({ path: "test-results/s5c-ventas-decidida.png" })
  expect([...errors, ...theirs]).toEqual([])
  await vera.context.close()
})

test("el Dueño rechaza, con el teclado", async ({ page, browser }) => {
  const vera = await newPerson(browser, page, "Ventas")
  const p = proposalInChat(vera, unique("Plan"))
  await inbox(page)
  const theirs = card(page, p.summary)
  await theirs.getByRole("button", { name: "Confirmar" }).focus()
  await page.keyboard.press("Tab")
  await page.keyboard.press("Enter")
  await expect(theirs.getByRole("status")).toHaveText("Rechazada")
  await expect(theirs.getByRole("status")).toBeFocused()
  expect(planStatus(p.plan)).toBe("PROPOSED")
  await openChat(vera.page, p.chat)
  await expect(card(vera.page, p.summary).getByRole("status")).toContainText("Rechazada por")
  await vera.context.close()
})

test("dos personas que aprueban a la vez: gana una y la otra lo ve explicado", async ({ page, browser }) => {
  const otra = await newPerson(browser, page, "Dueño")
  const errors = consoleErrors(otra.page)
  const vera = await newPerson(browser, page, "Ventas")
  const p = proposalInChat(vera, unique("Plan"))
  await Promise.all([inbox(page), inbox(otra.page)])
  const buttons = [page, otra.page].map((x) => card(x, p.summary).getByRole("button", { name: "Confirmar" }))
  await Promise.all(buttons.map((b) => expect(b).toBeVisible()))
  await Promise.all(buttons.map((b) => b.click()))
  const said = await Promise.all(
    [page, otra.page].map(async (x) => {
      const status = card(x, p.summary).getByRole("status")
      await expect(status).toHaveText(/^Hecho|Ya no está pendiente/)
      return (await status.textContent()) ?? ""
    }),
  )
  expect(said.sort()).toEqual(["Hecho", "Ya no está pendiente: otra persona la decidió o caducó."])
  expect(timesConfirmed(p.proposal)).toBe(1)
  expect(unexpected(errors)).toEqual([])
  await otra.context.close()
  await vera.context.close()
})

test("una que caduca mientras se mira pierde los botones y lo explica", async ({ page, browser }) => {
  const vera = await newPerson(browser, page, "Ventas")
  const p = proposalInChat(vera, unique("Plan"), { expiresIn: 12 })
  await openChat(vera.page, p.chat)
  const mine = card(vera.page, p.summary)
  await expect(mine.getByRole("button", { name: "Retirar" })).toBeVisible()
  await expect(mine.getByRole("status")).toContainText("Caducó: pídeselo de nuevo", { timeout: 20_000 })
  await expect(mine.getByRole("button")).toHaveCount(0)
  await vera.context.close()
})

test("lo que escribe el modelo es texto, y los enlaces enseñan a dónde van", async ({ page, browser }) => {
  const vera = await newPerson(browser, page, "Ventas")
  const errors = consoleErrors(vera.page)
  await vera.page.goto("/assistant")
  await expect(vera.page.getByText("Tú confirmas cada cambio.")).toBeVisible()
  await vera.page.screenshot({ path: "test-results/s5c-chat-vacio.png" })
  await box(vera.page).fill("hola")
  await vera.page.keyboard.press("Enter")
  const link = vera.page.getByRole("link", { name: "tu banco (sitio-falso.example)" })
  await expect(link).toBeVisible()
  await expect(vera.page.locator('a[href^="javascript"], img[src="x"]')).toHaveCount(0)
  expect(errors).toEqual([])
  await vera.context.close()
})

test("si se cierra la sesión a mitad de respuesta, lo dice y no se pierde lo que se escribía", async ({ page, browser }) => {
  const vera = await newPerson(browser, page, "Ventas")
  const errors = consoleErrors(vera.page)
  await vera.page.goto("/assistant")
  await box(vera.page).fill("espera un rato")
  await vera.page.keyboard.press("Enter")
  await expect(vera.page.getByText("Empiezo a mirarlo")).toBeVisible()
  await box(vera.page).fill("lo siguiente que iba a pedir")

  // Sale en otro equipo: cierra todas sus sesiones.
  const other = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const elsewhere = await other.newPage()
  await login(elsewhere, vera)
  await account(elsewhere, vera.name).click()
  await elsewhere.getByRole("menuitem", { name: "Salir" }).click()
  await expect(elsewhere).toHaveURL(/salida=1/)

  await expect(vera.page.getByRole("link", { name: "Volver a entrar" })).toBeVisible({ timeout: 30_000 })
  await vera.page.screenshot({ path: "test-results/s5c-sesion-cerrada.png" })
  await vera.page.getByRole("link", { name: "Volver a entrar" }).click()
  await expect(vera.page).toHaveURL(/\/login\?caducada=1&callbackUrl=%2Fassistant/)
  await vera.page.getByLabel("Correo").fill(vera.email)
  await vera.page.getByLabel("Contraseña").fill(vera.password)
  await vera.page.getByRole("button", { name: "Entrar" }).click()
  await expect(vera.page).toHaveURL(/\/assistant$/)
  await expect(box(vera.page)).toHaveValue("lo siguiente que iba a pedir")
  expect(unexpected(errors)).toEqual([])
  await other.close()
  await vera.context.close()
})

test("si caduca la sesión y entra otra persona, no queda nada de la anterior, tampoco en otra pestaña", async ({ page, browser }) => {
  const vera = await newPerson(browser, page, "Ventas")
  const luis = await newPerson(browser, page, "Ventas")
  await luis.context.close()
  const p = proposalInChat(vera, unique("Plan"))
  await openChat(vera.page, p.chat)
  await box(vera.page).fill("borrador de Vera")
  const second = await vera.context.newPage()
  await openChat(second, p.chat)
  const third = await vera.context.newPage()
  await openChat(third, p.chat)

  await vera.context.clearCookies()
  // Esta pide algo sin sesión: Next la lleva a /login sin carga completa. (Si ya la llevó otra petición, no hay qué pulsar.)
  await third.getByRole("button", { name: p.chat, exact: true }).first().click({ timeout: 3_000 }).catch(() => {})
  await expect(third).toHaveURL(/\/login\?caducada=1/)
  await expect(third.getByText("Secreto de quien pregunta")).toHaveCount(0)
  await login(vera.page, luis, "/login?caducada=1")
  await expect(account(vera.page, luis.name)).toBeVisible()
  // La otra pestaña se recarga sola y ya es de Luis.
  await expect(second.getByText("Secreto de quien pregunta")).toHaveCount(0)
  await third.goBack()
  await expect(account(third, luis.name).or(third.getByRole("heading", { name: "Entrar en Chismoso" })).or(box(third)).first()).toBeVisible()
  await expect(third.getByText("Secreto de quien pregunta")).toHaveCount(0)
  for (const tab of [vera.page, second, third]) {
    await tab.goto("/assistant")
    await expect(box(tab)).toHaveValue("")
    await expect(tab.getByText("Aún no hay conversaciones", { exact: false }).or(tab.getByText("No hay conversaciones", { exact: false })).first()).toBeVisible()
    await expect(tab.getByText(p.chat)).toHaveCount(0)
    const stored = await tab.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))
    expect(stored).not.toContain("borrador de Vera")
    expect(stored).not.toContain(p.session)
  }
  await vera.context.close()
})

test("sin permiso de IA no hay asistente", async ({ page, browser }) => {
  const sol = await newPerson(browser, page, "Solo lectura")
  await expect(sol.page.getByRole("button", { name: /asistente/i })).toHaveCount(0)
  await sol.page.goto("/assistant")
  await expect(sol.page.getByText("No tienes permiso para ver esto")).toBeVisible()
  expect((await sol.page.request.get("/api/assistant/proposals")).status()).toBe(403)
  await sol.context.close()
})

test("en el móvil: la bandeja y la tarjeta caben, y se puede decidir", async ({ page, browser }) => {
  const vera = await newPerson(browser, page, "Ventas")
  const p = proposalInChat(vera, unique("Plan con un nombre bastante largo para ver cómo parte"))
  const fits = (x: Page) => x.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  await page.setViewportSize({ width: 390, height: 844 })
  await inbox(page)
  await expect(card(page, p.summary)).toBeVisible()
  expect(await fits(page)).toBe(true)
  await page.screenshot({ path: "test-results/s5c-movil-bandeja.png", fullPage: true })
  await vera.page.setViewportSize({ width: 390, height: 844 })
  await vera.page.goto("/")
  await vera.page.getByRole("button", { name: /Abrir asistente/ }).click()
  await expect(vera.page.getByText("Tú confirmas cada cambio.")).toBeVisible()
  expect(await fits(vera.page)).toBe(true)
  await vera.page.screenshot({ path: "test-results/s5c-movil-chat.png" })
  await card(page, p.summary).getByRole("button", { name: "Confirmar" }).click()
  await expect(card(page, p.summary).getByRole("status")).toHaveText("Hecho")
  await vera.context.close()
})
