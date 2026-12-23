import { expect, test, type BrowserContext, type Page } from "@playwright/test"
import { account, consoleErrors, createRole, grant, invite, login, newPerson, owner, OWNER_STATE, unique } from "./helpers"

// Contra la API real y una base de pruebas con su semilla. La persona de `page` es el Dueño.
const NOBODY = { cookies: [], origins: [] }
const SESSION = "authjs.session-token"
const sessionOf = async (context: BrowserContext) => {
  const { value, expires } = (await context.cookies()).find((c) => c.name === SESSION)!
  return { value, expires }
}
/** Lo que haría el cliente de Auth.js para «actualizar» la sesión: aquí no existe y no toca la cookie. */
async function updateSession(context: BrowserContext, data: object) {
  const { csrfToken } = (await (await context.request.get("/auth/csrf")).json()) as { csrfToken: string }
  for (const res of [await context.request.post("/auth/session", { data: { csrfToken, data } }), await context.request.get("/auth/session")]) {
    expect(res.status()).toBe(404)
    expect(res.headers()["set-cookie"]).toBeUndefined()
  }
}
const menu = (page: Page) => page.getByRole("navigation", { name: "Principal" })

test.describe("sin sesión", () => {
  test.use({ storageState: NOBODY })

  test("ninguna pantalla se abre, la API de la web da 401 y el icono sigue abierto", async ({ page, request }) => {
    await page.goto("/settings/users?x=1")
    await expect(page).toHaveURL(/\/login\?callbackUrl=%2Fsettings%2Fusers%3Fx%3D1$/)
    await expect(page.getByRole("heading", { level: 1, name: "Entrar en Chismoso" })).toBeVisible()
    for (const path of ["/api/knowledge/export", "/api/agent-plans", "/api/agent-plans/activity"]) expect((await request.get(path)).status(), path).toBe(401)
    expect((await request.get("/icon.png")).status()).toBe(200)
  })

  test("contraseña mala y correo que no existe dicen lo mismo", async ({ page }) => {
    const texts: string[] = []
    for (const email of [owner().email, "no-existe@example.com"]) {
      await login(page, { email, password: "no-es-la-clave" })
      texts.push((await page.getByRole("alert").filter({ hasText: "contraseña" }).textContent()) ?? "")
      await expect(page).toHaveURL(/\/login/)
      // El correo sigue escrito; la contraseña, no.
      await expect(page.getByLabel("Correo")).toHaveValue(email)
      await expect(page.getByLabel("Contraseña")).toHaveValue("")
    }
    expect(texts[0]).toBe("El correo o la contraseña no son correctos.")
    expect(texts[1]).toBe(texts[0])
  })

  test("las pantallas de los enlaces no mandan su dirección a nadie", async ({ request }) => {
    for (const path of ["/invitacion?token=falso", "/recuperar/confirmar?token=falso"]) {
      const res = await request.get(path)
      expect(res.headers()["referrer-policy"], path).toBe("no-referrer")
      expect(res.headers()["cache-control"], path).toMatch(/no-store|no-cache|private/)
    }
  })
})

test.describe("con sesión", () => {
  test.use({ storageState: OWNER_STATE })

  test("invitación completa: crea la cuenta, entra y ve solo lo de su rol", async ({ page, browser }) => {
    const errors = consoleErrors(page)
    const role = await createRole(page, ["Tasas: Ver"])
    const luis = await newPerson(browser, page, role)
    const theirs = consoleErrors(luis.page)

    const cookies = (await luis.context.cookies()).filter((c) => c.name.includes("session-token"))
    expect(cookies.map((c) => [c.name, c.httpOnly, c.sameSite])).toEqual([[SESSION, true, "Lax"]])

    await expect(menu(luis.page).getByRole("link", { name: /^Tasas/ })).toBeVisible()
    await expect(menu(luis.page).getByRole("link", { name: "Usuarios" })).toHaveCount(0)
    await luis.page.goto("/settings/users")
    await expect(luis.page.getByText("No tienes permiso", { exact: false }).first()).toBeVisible()
    await expect(luis.page).toHaveURL(/\/settings\/users$/)
    await expect(luis.page.getByText(owner().email)).toHaveCount(0)

    // El enlace solo sirve una vez.
    await luis.page.goto(luis.link)
    await expect(luis.page.getByText(/ya se usó/)).toBeVisible()
    expect(errors).toEqual([])
    expect(theirs).toEqual([])
    await luis.context.close()
  })

  test("salir anula la cookie, y nada de lo que se mande desde el navegador la revive", async ({ page, browser }) => {
    const luis = await newPerson(browser, page, await createRole(page, ["Tasas: Ver"]))
    const stolen = await luis.context.cookies()
    await account(luis.page, luis.name).click()
    await luis.page.getByRole("menuitem", { name: "Salir" }).click()
    await expect(luis.page).toHaveURL(/\/login\?salida=1$/)
    expect((await luis.context.cookies()).filter((c) => c.name === SESSION)).toEqual([])

    const thief = await browser.newContext({ storageState: { cookies: stolen, origins: [] } })
    const other = await thief.newPage()
    await other.goto("/rates")
    await expect(other).toHaveURL(/\/login/)
    for (const data of [{ sv: 2 }, { sv: 99, user: { sessionVersion: 99 } }, { userId: "00000000-0000-4000-8000-000000000000" }]) {
      await updateSession(thief, data)
      expect((await thief.request.get("/api/agent-plans/activity")).status(), JSON.stringify(data)).toBe(401)
      await other.goto("/rates")
      await expect(other).toHaveURL(/\/login/)
    }
    await thief.close()
    await luis.context.close()
  })

  test("actualizar la sesión desde el navegador no cambia de persona", async ({ page, browser }) => {
    const luis = await newPerson(browser, page, await createRole(page, ["Tasas: Ver"]))
    // El id del Dueño, tal como llega a su propia pantalla.
    const mine = /\\"user\\":\{\\"id\\":\\"([0-9a-f-]{36})/.exec(await (await page.request.get("/")).text())?.[1]
    expect(mine).toBeTruthy()
    const before = await sessionOf(luis.context)
    await updateSession(luis.context, { userId: mine, user: { id: mine } })
    expect(await sessionOf(luis.context)).toEqual(before)
    await luis.page.goto("/rates")
    await expect(account(luis.page, luis.name)).toBeVisible()
    await luis.context.close()
  })

  test("la sesión caduca a los 7 días de entrar: ninguna ruta de acceso la alarga", async ({ page, browser }) => {
    const luis = await newPerson(browser, page, await createRole(page, ["Tasas: Ver"]))
    const before = await sessionOf(luis.context)
    const days = (before.expires - Date.now() / 1000) / 86_400
    expect(days).toBeGreaterThan(6.9)
    expect(days).toBeLessThanOrEqual(7)
    // La caducidad va en segundos: así una cookie nueva no podría tener la misma.
    await luis.page.waitForTimeout(1_100)
    for (const path of ["/auth/session", "/auth/session/", "/auth//session", "/auth/SESSION", "/auth/%73ession", "/auth/session?update", "/auth/csrf", "/auth/providers", "/auth/signin", "/rates"]) {
      await luis.context.request.get(path)
      await luis.context.request.post(path, { data: {} })
      expect(await sessionOf(luis.context), path).toEqual(before)
    }
    await luis.context.close()
  })

  test("recuperar la contraseña de principio a fin", async ({ page, browser }) => {
    const luis = await newPerson(browser, page, await createRole(page, ["Tasas: Ver"]))
    const visitor = await browser.newContext({ storageState: NOBODY })
    const outside = await visitor.newPage()
    await outside.goto("/recuperar")
    await outside.getByLabel("Correo").fill(luis.email)
    await outside.getByRole("button").first().click()
    await expect(outside.getByText(/Si ese correo tiene cuenta/)).toBeVisible()

    await page.goto("/settings/users")
    await page.getByRole("button", { name: `Enlace de contraseña para ${luis.name}` }).click()
    const link = await page.getByRole("dialog").getByLabel("Enlace").inputValue()
    await page.getByRole("button", { name: "Ya lo he guardado" }).click()

    await outside.goto(link)
    await outside.locator('input[name="password"]').fill("otra-clave-distinta-2")
    await outside.locator('input[name="confirm"]').fill("otra-clave-distinta-2")
    await outside.locator('button[type="submit"]').click()
    await expect(outside).toHaveURL(/\/login\?reset=1$/)
    // La sesión que estaba abierta se cierra, y la clave vieja ya no entra.
    await luis.page.goto("/rates")
    await expect(luis.page).toHaveURL(/\/login/)
    await login(outside, luis)
    await expect(outside.getByText("El correo o la contraseña no son correctos.")).toBeVisible()
    await login(outside, { ...luis, password: "otra-clave-distinta-2" })
    await expect(account(outside, luis.name)).toBeVisible()
    await visitor.close()
    await luis.context.close()
  })

  test("cambiar la propia contraseña deja dentro aquí y cierra lo demás", async ({ page, browser }) => {
    const luis = await newPerson(browser, page, await createRole(page, ["Tasas: Ver"]))
    const errors = consoleErrors(luis.page)
    const before = await luis.context.cookies()
    const change = async (current: string) => {
      await luis.page.getByLabel("Contraseña actual").fill(current)
      await luis.page.getByLabel("Contraseña nueva").fill("clave-cambiada-3")
      await luis.page.getByLabel("Repite la nueva").fill("clave-cambiada-3")
      await luis.page.getByRole("button", { name: "Cambiar contraseña" }).click()
    }
    await account(luis.page, luis.name).click()
    await luis.page.getByRole("menuitem", { name: "Cambiar mi contraseña" }).click()
    await change("no-es-esta-1")
    await expect(luis.page.getByText("La contraseña actual no es correcta.").first()).toBeVisible()
    await change(luis.password)
    await expect(luis.page.getByText("Contraseña cambiada")).toBeVisible()
    await luis.page.goto("/rates")
    await expect(account(luis.page, luis.name)).toBeVisible()
    await expect(luis.page).toHaveURL(/\/rates$/)

    const old = await browser.newContext({ storageState: { cookies: before, origins: [] } })
    const oldPage = await old.newPage()
    await oldPage.goto("/rates")
    await expect(oldPage).toHaveURL(/\/login/)
    expect(errors).toEqual([])
    await old.close()
    await luis.context.close()
  })

  test("retirar una invitación y ampliar un rol anulan sus enlaces", async ({ page, browser }) => {
    const role = await createRole(page, ["Tasas: Ver"])
    const [a, b] = [1, 2].map(() => `${unique("inv").replace(" ", "-")}@example.com`)
    const first = await invite(page, a, role)
    const second = await invite(page, b, role)
    await page.getByRole("button", { name: `Retirar la invitación de ${a}` }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Retirar" }).click()
    await expect(page.getByRole("cell", { name: a })).toHaveCount(0)

    await page.goto("/settings/roles")
    await page.getByRole("list", { name: "Roles" }).getByRole("button", { name: role }).click()
    await grant(page, role, ["Ofertas: Ver"])

    const visitor = await browser.newContext({ storageState: NOBODY })
    const outside = await visitor.newPage()
    for (const link of [first, second]) {
      await outside.goto(link)
      await expect(outside.getByRole("heading", { name: "Esta invitación no sirve" })).toBeVisible()
    }
    await visitor.close()
  })

  test("cambiar el rol se nota al momento y desactivar echa a la persona", async ({ page, browser }) => {
    const [first, second] = [await createRole(page, ["Tasas: Ver"]), await createRole(page, ["Ofertas: Ver"])]
    const luis = await newPerson(browser, page, first)
    await page.goto("/settings/users")
    await page.getByRole("combobox", { name: `Rol de ${luis.name}` }).click()
    await page.getByRole("option", { name: second, exact: true }).click()
    await expect(page.getByText(`Rol de ${luis.name} cambiado`)).toBeVisible()
    await luis.page.goto("/offers")
    await expect(menu(luis.page).getByRole("link", { name: /^Ofertas/ })).toBeVisible()
    await expect(menu(luis.page).getByRole("link", { name: /^Tasas/ })).toHaveCount(0)

    await page.getByRole("button", { name: `Desactivar a ${luis.name}` }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Desactivar" }).click()
    await expect(page.getByRole("button", { name: `Reactivar a ${luis.name}` })).toBeVisible()
    await luis.page.goto("/offers")
    await expect(luis.page).toHaveURL(/\/login/)
    // Desactivar quita el acceso a la empresa: la contraseña vale, pero no hay nada que ver.
    await login(luis.page, luis)
    await expect(luis.page.getByRole("heading", { name: "Tu cuenta no puede entrar todavía" })).toBeVisible()
    await expect(menu(luis.page).getByRole("link", { name: /^Ofertas/ })).toHaveCount(0)
    await luis.context.close()
  })

  test("dos personas a la vez: cada una ve lo suyo", async ({ page, browser }) => {
    const luis = await newPerson(browser, page, await createRole(page, ["Tasas: Ver", "Usuarios: Ver"]))
    await page.goto("/settings/users")
    const ownerName = (await page.getByRole("button", { name: /^Tu cuenta/ }).getAttribute("aria-label")) ?? ""
    for (let i = 0; i < 4; i++) {
      await Promise.all([page.goto("/settings/users"), luis.page.goto("/settings/users")])
      await Promise.all([expect(page.getByRole("button", { name: ownerName })).toBeVisible(), expect(account(luis.page, luis.name)).toBeVisible()])
      await expect(page.getByRole("button", { name: "Invitar", exact: true })).toBeVisible()
      await expect(luis.page.getByRole("button", { name: "Invitar", exact: true })).toHaveCount(0)
    }
    const bodies = await Promise.all(Array.from({ length: 20 }, async (_, i) => ({ i, html: await (await (i % 2 ? page : luis.page).request.get("/settings/users")).text() })))
    for (const { i, html } of bodies) {
      const [mine, other] = i % 2 ? [ownerName.replace("Tu cuenta: ", ""), luis.name] : [luis.name, ownerName.replace("Tu cuenta: ", "")]
      expect(html.includes(mine), `respuesta ${i}`).toBe(true)
      expect(html.includes(other), `respuesta ${i}`).toBe(false)
    }
    await luis.context.close()
  })

  test("tras entrar solo se va a pantallas de aquí", async ({ page, browser }) => {
    const luis = await newPerson(browser, page, await createRole(page, ["Tasas: Ver"]))
    const visitor = await browser.newContext({ storageState: NOBODY })
    const outside = await visitor.newPage()
    for (const [callback, expected] of [["https://evil.test/", "/"], ["/\\evil.test", "/"], ["/rates", "/rates"]]) {
      await visitor.clearCookies()
      await login(outside, luis, `/login?callbackUrl=${encodeURIComponent(callback)}`)
      await expect(account(outside, luis.name)).toBeVisible()
      expect(new URL(outside.url()).pathname).toBe(expected)
      expect(new URL(outside.url()).hostname).not.toContain("evil")
    }
    await visitor.close()
    await luis.context.close()
  })

  test("si la sesión se cierra en otro equipo, al entrar se vuelve a la misma pantalla", async ({ page, browser }) => {
    const luis = await newPerson(browser, page, await createRole(page, ["Tasas: Ver", "Avisos: Ver"]))
    await luis.page.goto("/rates?vista=1")
    await expect(account(luis.page, luis.name)).toBeVisible()
    // Sale en otro equipo; aquí la pantalla sigue abierta y la campana pregunta al cambiar de pantalla.
    const other = await browser.newContext({ storageState: await luis.context.storageState() })
    const otherPage = await other.newPage()
    await otherPage.goto("/")
    await account(otherPage, luis.name).click()
    await otherPage.getByRole("menuitem", { name: "Salir" }).click()
    await expect(otherPage).toHaveURL(/salida=1$/)
    await luis.page.getByRole("button", { name: /^Notificaciones/ }).click()
    await expect(luis.page).toHaveURL(/\/login\?caducada=1&callbackUrl=%2Frates%3Fvista%3D1$/)
    await expect(luis.page.getByText("Tu sesión se ha cerrado. Vuelve a entrar.")).toBeVisible()
    await luis.page.getByLabel("Correo").fill(luis.email)
    await luis.page.getByLabel("Contraseña").fill(luis.password)
    await luis.page.getByRole("button", { name: "Entrar" }).click()
    await expect(luis.page).toHaveURL(/\/rates\?vista=1$/)
    // Lo mismo si es la página la que se pide con la sesión ya cerrada, también desde el menú.
    await otherPage.goto("/login")
    await login(otherPage, luis)
    await account(otherPage, luis.name).click()
    await otherPage.getByRole("menuitem", { name: "Salir" }).click()
    await expect(otherPage).toHaveURL(/salida=1$/)
    await menu(luis.page).getByRole("link", { name: /^Notificaciones/ }).click()
    await expect(luis.page).toHaveURL(/\/login\?caducada=1&callbackUrl=%2F(notifications|rates%3Fvista%3D1)$/)
    await other.close()
    await luis.context.close()
  })

  test("cambiar de rol con permisos sin guardar pregunta antes de descartarlos", async ({ page }) => {
    const role = await createRole(page, ["Tasas: Ver"])
    const list = page.getByRole("list", { name: "Roles" })
    await page.getByRole("checkbox", { name: "Ofertas: Ver", exact: true }).click()
    await list.getByRole("button", { name: /^Dueño/ }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Cancelar" }).click()
    await expect(page.getByRole("checkbox", { name: "Ofertas: Ver", exact: true })).toBeChecked()
    await list.getByRole("button", { name: /^Dueño/ }).click()
    await page.getByRole("dialog").getByRole("button", { name: "Descartar y cambiar" }).click()
    await expect(page.getByRole("heading", { level: 2, name: "Dueño" })).toBeVisible()
    await list.getByRole("button", { name: role }).click()
    await expect(page.getByRole("checkbox", { name: "Ofertas: Ver", exact: true })).not.toBeChecked()
  })

  test("la auditoría filtra y enseña qué cambió", async ({ page }) => {
    const errors = consoleErrors(page)
    const role = await createRole(page, ["Tasas: Ver"])
    await page.goto("/audit")
    await page.getByRole("combobox", { name: "Qué" }).click()
    await page.getByRole("option", { name: "Cambió un rol", exact: true }).click()
    const line = page.getByRole("row").filter({ hasText: "Cambió un rol" }).first()
    await expect(line).toBeVisible()
    await line.click()
    await expect(page.getByRole("dialog").getByText("tasas.ver")).toBeVisible()
    expect(role).toBeTruthy()
    expect(errors).toEqual([])
  })

  test("en un móvil se puede usar sin desbordar la página", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 740 })
    for (const path of ["/settings/users", "/settings/roles", "/audit"]) {
      await page.goto(path)
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible()
      await expect(page.getByRole("table").first()).toBeVisible()
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow, path).toBeLessThanOrEqual(0)
    }
  })
})
