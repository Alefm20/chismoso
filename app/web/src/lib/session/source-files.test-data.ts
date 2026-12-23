// Archivos de código de la web, para los tests que vigilan que nada quede sin proteger.
import { readdirSync } from "node:fs"
import { join, sep } from "node:path"

export const SRC = join(__dirname, "../..")

/** Rutas desde src/, con «/», de todo el código que no es de test. */
export function sourceFiles(): string[] {
  return readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .map((f) => f.split(sep).join("/"))
    .filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !/\.(test|test-data|d)\.[cm]?[jt]sx?$/.test(f))
    .sort()
}
