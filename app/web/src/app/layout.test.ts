// @vitest-environment node
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"

it("la web se declara en español, para lectores de pantalla y traductores", () => {
  expect(readFileSync(join(__dirname, "layout.tsx"), "utf8")).toMatch(/<html\s+lang="es"/)
})
