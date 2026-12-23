import { readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// ui/ solo pinta lo que recibe: sin estado global ni llamadas a la API.
describe("components/assistant/ui", () => {
  const dir = dirname(fileURLToPath(import.meta.url));
  const files = readdirSync(dir).filter((f) => f.endsWith(".tsx") && !f.includes(".test."));
  it.each(files)("%s no importa estado, server actions ni usa fetch", (file) => {
    const source = readFileSync(`${dir}/${file}`, "utf8");
    expect(source).not.toMatch(/from "(\.\.\/(state|chat|shells|cards)\/|@\/server-actions)/);
    expect(source).not.toMatch(/\bfetch\(/);
  });
});
