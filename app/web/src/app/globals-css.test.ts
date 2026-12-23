import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Regresión: `--font-sans: var(--font-sans)` era circular; una custom property
// circular es inválida y el navegador caía en su fuente por defecto (Times).
const css = readFileSync(join(__dirname, "globals.css"), "utf8");
const theme = /@theme inline\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? "";
const vars = [...theme.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, name, value]) => ({ name, value: value.trim() }));

describe("globals.css · @theme", () => {
  it("lee el bloque @theme inline", () => {
    expect(vars.length).toBeGreaterThan(0);
  });

  it("ninguna variable se define a partir de sí misma", () => {
    const circular = vars.filter(({ name, value }) => new RegExp(`var\\(\\s*${name}\\s*[,)]`).test(value)).map((v) => v.name);
    expect(circular).toEqual([]);
  });

  it("la fuente sans es Space Grotesk (la variable que define next/font en el layout)", () => {
    expect(vars.find((v) => v.name === "--font-sans")?.value).toBe("var(--font-space-grotesk)");
  });
});
