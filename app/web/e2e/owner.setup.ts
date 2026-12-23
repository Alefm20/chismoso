import { expect, test } from "@playwright/test"
import { login, owner, OWNER_STATE } from "./helpers"

// La sesión del Dueño se usa en todas las pruebas: ninguna debe cerrarla ni cambiar su contraseña.
test("entra el Dueño", async ({ page }) => {
  await login(page, owner())
  await expect(page.getByRole("button", { name: /^Tu cuenta/ })).toBeVisible()
  await page.context().storageState({ path: OWNER_STATE })
})
