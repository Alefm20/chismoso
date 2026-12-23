import { expect, type Browser, type Page } from "@playwright/test"

export const OWNER_STATE = "test-results/.auth/owner.json"

/** Persona de la semilla de la base de pruebas: las mismas variables que usa `npm run db:seed`. */
export function owner() {
  const email = process.env.SEED_OWNER_EMAIL
  const password = process.env.SEED_OWNER_PASSWORD
  if (!email || !password) throw new Error("Faltan SEED_OWNER_EMAIL y SEED_OWNER_PASSWORD, las de la semilla de la base de pruebas")
  return { email, password }
}

/** Errores de consola y excepciones de una página. Llamar antes de navegar. */
export function consoleErrors(page: Page): string[] {
  const errors: string[] = []
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text())
  })
  page.on("pageerror", (e) => errors.push(e.message))
  return errors
}

export async function login(page: Page, who: { email: string; password: string }, path = "/login") {
  await page.goto(path)
  await page.getByLabel("Correo").fill(who.email)
  await page.getByLabel("Contraseña").fill(who.password)
  await page.getByRole("button", { name: "Entrar" }).click()
}

let count = 0
export const unique = (name: string) => `${name} ${Date.now().toString(36)}${process.pid.toString(36)}${count++}`

/** Crea un rol con esos permisos («Tasas: Ver») y devuelve su nombre. */
export async function createRole(admin: Page, permissions: string[]) {
  const name = unique("Rol")
  await admin.goto("/settings/roles")
  await admin.getByRole("button", { name: "Nuevo rol" }).click()
  await admin.getByRole("dialog").getByLabel("Nombre").fill(name)
  await admin.getByRole("button", { name: "Crear rol" }).click()
  await expect(admin.getByRole("heading", { level: 2, name })).toBeVisible()
  if (permissions.length) await grant(admin, name, permissions)
  return name
}

/** Marca permisos en el rol abierto y guarda. */
export async function grant(admin: Page, role: string, permissions: string[]) {
  for (const p of permissions) await admin.getByRole("table", { name: `Permisos de ${role}` }).getByRole("checkbox", { name: p, exact: true }).click()
  await admin.getByRole("button", { name: "Guardar permisos" }).click()
  await expect(admin.getByText(`Permisos de «${role}» guardados`).first()).toBeVisible()
}

/** Lee el enlace de un solo uso y cierra el diálogo. */
export async function takeLink(admin: Page) {
  const field = admin.getByRole("dialog").getByLabel("Enlace")
  const link = await field.inputValue()
  await admin.getByRole("button", { name: "Ya lo he guardado" }).click()
  await expect(field).toHaveCount(0)
  return link
}

export async function invite(admin: Page, email: string, role: string) {
  await admin.goto("/settings/users")
  await admin.getByRole("button", { name: "Invitar", exact: true }).click()
  await admin.getByRole("dialog").getByLabel("Correo").fill(email)
  await admin.getByRole("dialog").getByRole("combobox", { name: "Rol" }).click()
  await admin.getByRole("option", { name: role, exact: true }).click()
  await admin.getByRole("button", { name: "Crear invitación" }).click()
  return takeLink(admin)
}

/** Invita a alguien nuevo y acepta en otro navegador: queda dentro, con su cuenta recién creada. */
export async function newPerson(browser: Browser, admin: Page, role: string) {
  const name = unique("Persona")
  const who = { name, email: `${name.replace(" ", "-").toLowerCase()}@example.com`, password: "clave-de-prueba-1", link: "" }
  who.link = await invite(admin, who.email, role)
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } })
  const page = await context.newPage()
  await page.goto(who.link)
  await page.getByLabel("Tu nombre").fill(name)
  await page.getByLabel("Contraseña", { exact: true }).fill(who.password)
  await page.getByLabel("Repite la contraseña").fill(who.password)
  await page.getByRole("button", { name: "Crear cuenta y entrar" }).click()
  await expect(account(page, name)).toBeVisible()
  return { ...who, context, page }
}

export const account = (page: Page, name: string) => page.getByRole("button", { name: `Tu cuenta: ${name}` })
