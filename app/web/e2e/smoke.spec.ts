import { expect, test } from "@playwright/test";

// Requiere app/api (127.0.0.1:4000) y la web levantadas.
for (const path of ["/", "/assistant", "/agent", "/notifications", "/settings"]) {
  test(`${path} abre sin errores de consola`, async ({ page }) => {
    const errors: string[] = [];
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    page.on("pageerror", (e) => errors.push(e.message));
    const response = await page.goto(path);
    expect(response?.ok()).toBe(true);
    await expect(page.getByRole("heading", { level: 1 })).toBeAttached();
    expect(errors).toEqual([]);
  });
}
