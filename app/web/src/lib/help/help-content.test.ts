import { readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { GENERAL_HELP, HELP_CONTENT } from "./help-content"
import { resolveHelp } from "./resolve-help"

// Cobertura de la ayuda: cada página del dashboard tiene la suya o la de su pantalla, y
// ninguna entrada está vacía ni enlaza a una ruta que no existe.
const DASHBOARD = join(__dirname, "../../app/(app)")

function pageRoutes(dir: string): string[] {
  const routes: string[] = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) routes.push(...pageRoutes(full))
    else if (name === "page.tsx") {
      const rel = relative(DASHBOARD, dir).split("\\").join("/")
      routes.push(rel ? `/${rel}` : "/")
    }
  }
  return routes
}

const routes = pageRoutes(DASHBOARD)

describe("HELP_CONTENT", () => {
  it("hay ayuda para cada página del dashboard", () => {
    expect(routes.length).toBeGreaterThanOrEqual(5)
    for (const route of routes) expect(resolveHelp(route, HELP_CONTENT, GENERAL_HELP), `falta la ayuda de ${route}`).not.toBe(GENERAL_HELP)
  })

  it("ninguna entrada está vacía", () => {
    for (const [route, help] of Object.entries({ ...HELP_CONTENT, general: GENERAL_HELP })) {
      expect(help.title, route).not.toBe("")
      expect(help.summary.length, route).toBeGreaterThan(20)
      expect(help.sections.length, route).toBeGreaterThan(0)
      for (const s of help.sections) {
        expect(s.actions.length, `${route} › ${s.title}`).toBeGreaterThan(0)
        for (const a of s.actions) expect(a.detail.length, `${route} › ${a.label}`).toBeGreaterThan(5)
      }
    }
  })

  it("los enlaces relacionados apuntan a páginas que existen", () => {
    for (const [route, help] of Object.entries(HELP_CONTENT)) {
      for (const r of help.related ?? []) expect(routes, `${route} → ${r.href}`).toContain(r.href)
    }
  })
})
