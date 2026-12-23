import { expect, test } from "@playwright/test";
import { OWNER_STATE } from "./helpers";

test.use({ storageState: OWNER_STATE });

// Requiere app/api y la web levantadas. Ruta → nombre de su asistente.
const SCREENS = {
  "/": "Resumen",
  "/notifications": "Notificaciones",
  "/market": "Estudio de mercado",
  "/competitors": "Competencias",
  "/offers": "Ofertas",
  "/matching": "Emparejar",
  "/products": "Productos",
  "/collection": "Recogida de precios",
  "/rates": "Tasas",
  "/rates/usage": "Tasas",
  "/assistant": "Todo el sistema",
  "/agent": "Centro del agente",
  "/settings": "Configuración",
  "/settings/tiodomin": "Conexión TioDomin",
  "/settings/users": "Usuarios y roles",
  "/settings/roles": "Usuarios y roles",
  "/audit": "Auditoría",
};

for (const [path, assistant] of Object.entries(SCREENS)) {
  test(`${path} abre con su asistente y sin errores de consola`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));
    const response = await page.goto(path);
    expect(response?.ok()).toBe(true);
    await expect(page.getByRole("heading", { level: 1 })).toBeAttached();
    if (path !== "/assistant") await page.getByRole("button", { name: /^Abrir asistente/ }).click();
    await expect(page.getByText(`Pantalla: ${assistant}`, { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
