import { expect, test } from "@playwright/test"

// Requieren findwork-api (127.0.0.1:4000) y la web levantadas. Los flujos
// con datos se saltan si la bandeja está vacía (Gmail sin conectar/sincronizar).

test("la bandeja carga con sus dos paneles", async ({ page }) => {
  await page.goto("/communications")
  await expect(page.getByRole("heading", { name: "Comunicaciones" })).toBeVisible()
  await expect(page.getByLabel("Buscar contactos")).toBeVisible()
  await expect(page.getByRole("link", { name: "Pendientes de aprobar" })).toBeVisible()
})

test("abrir contacto → lista → abrir mensaje → queda leído", async ({ page }) => {
  await page.goto("/communications?filter=unread")
  const contact = page.getByRole("list", { name: "Contactos" }).getByRole("link").first()
  test.skip((await contact.count()) === 0, "No hay contactos con mensajes sin leer")
  await contact.click()
  await expect(page).toHaveURL(/contact=/)
  const unread = page.locator('ul[aria-label="Mensajes"] a[data-unread="true"]').first()
  test.skip((await unread.count()) === 0, "El contacto no tiene mensajes sin leer")
  const href = await unread.getAttribute("href")
  await unread.click()
  await expect(page.locator("#mail-message-subject")).toBeFocused()
  await page.getByRole("link", { name: "Volver a la lista" }).click()
  const messageId = new URLSearchParams(href!.split("?")[1]).get("message")
  await expect(page.locator(`a[href*="message=${messageId}"]`)).not.toHaveAttribute("data-unread", "true")
})

// Enviar llama a POST /communications/send con Gmail real: solo se ejecuta
// contra una API con el envío stubbeado (E2E_MAIL_STUB=1).
test("aprobar → enviar (stub) → aparece en la bandeja", async ({ page }) => {
  test.skip(!process.env.E2E_MAIL_STUB, "Requiere API con envío stubbeado (E2E_MAIL_STUB=1)")
  await page.goto("/communications?filter=pending")
  const approve = page.getByRole("button", { name: "Aprobar" }).first()
  test.skip((await approve.count()) === 0, "No hay borradores pendientes")
  await approve.click()
  await expect(page.getByText("Borrador aprobado")).toBeVisible()
  await page.getByRole("button", { name: "Acciones" }).first().click()
  await page.getByRole("menuitem", { name: "Enviar" }).click()
  await expect(page.getByText("Correo enviado")).toBeVisible()
  await page.getByRole("link", { name: "Todos" }).click()
  await page.getByRole("list", { name: "Contactos" }).getByRole("link").first().click()
  await expect(page.getByRole("img", { name: "Enviado" }).first()).toBeVisible()
})
