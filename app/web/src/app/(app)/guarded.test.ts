import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { NAV } from "@/components/app/nav/nav.config"

// Toda página del dashboard es un PageGuard: nada se calcula ni se pide antes de
// comprobar la sesión y el permiso en el servidor, que es el mismo del menú.
function pages(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return pages(full)
    return name === "page.tsx" ? [full] : []
  })
}
const ROOT = /export default function \w+\([^]*?\) \{\s*return \(?\s*<PageGuard permission=(?:"([\w.]+)"|\{(null)\})>/

const cases = pages(__dirname).map((file) => {
  const dir = relative(__dirname, join(file, ".."))
  return [dir ? `/${dir}` : "/", file] as const
})

describe("páginas del dashboard", () => {
  it("se encuentran", () => expect(cases.length).toBeGreaterThanOrEqual(16))

  it.each(cases)("%s comprueba sesión y permiso en el servidor", (route, file) => {
    const match = ROOT.exec(readFileSync(file, "utf8"))
    expect(match, "la página debe devolver directamente <PageGuard permission=…>").not.toBeNull()
    const entry = NAV.find((n) => n.href === route)
    // Una subpágina puede pedir un permiso más estricto que el de su pantalla.
    if (entry) expect(match![1] ?? null).toBe(entry.permission)
    else expect(match![1], "una subpágina siempre pide un permiso").toBeTruthy()
  })
})
