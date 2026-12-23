import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { resolveScope, type AssistantScopeInfo } from "@/lib/api/assistant-types"
import { GENERAL_HELP, HELP, HELP_CONTENT } from "@/lib/help/help-content"
import { resolveHelp } from "@/lib/help/resolve-help"
import { NAV, NAV_GROUPS } from "./nav.config"

// Contrato de la carcasa (DEC-122, REQ-110): toda página de (app) está en el menú, con
// su ayuda y su asistente (su carpeta en chat/ de la API), o cuelga de una que lo está
// (`/products/import`, `/products/[id]`) y usa los de esa.
const APP = join(__dirname, "../../../app/(app)")
const CHAT = join(__dirname, "../../../../../api/src/modules/assistant/chat")

function pageRoutes(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return pageRoutes(full)
    if (name !== "page.tsx") return []
    const rel = relative(APP, dir)
    return [rel ? `/${rel}` : "/"]
  })
}

const routes = pageRoutes(APP)

const field = (text: string, name: string) => JSON.parse(new RegExp(`^${name}: (.+)$`, "m").exec(text)![1])
const chats: AssistantScopeInfo[] = readdirSync(CHAT)
  .filter((d) => statSync(join(CHAT, d)).isDirectory())
  .map((dir) => {
    const text = readFileSync(join(CHAT, dir, "system-prompt.md"), "utf8")
    return { key: field(text, "key"), label: field(text, "label"), paths: field(text, "paths"), suggestions: [], tools: [] }
  })

/** Qué le falta a una página para cumplir el contrato; vacío si está bien. */
function problems(route: string): string[] {
  const own = NAV.filter((n) => n.href === route)
  if (own.length > 1) return ["repetida en el menú"]
  const [entry] = own.length
    ? own
    : NAV.filter((n) => n.href !== "/" && route.startsWith(`${n.href}/`)).sort((a, b) => b.href.length - a.href.length)
  if (!entry) return ["ni está en el menú ni cuelga de una pantalla que lo esté"]
  const out: string[] = []
  if (resolveHelp(route, HELP_CONTENT, GENERAL_HELP) !== HELP[entry.scope]) out.push(`su ayuda no es la de ${entry.href}`)
  if (resolveScope(route, chats) !== entry.scope) out.push(`su asistente no es el de ${entry.href}`)
  if (!chats.find((c) => c.key === entry.scope)?.paths.includes(entry.href)) out.push(`${entry.href} no está en su carpeta de chat`)
  return out
}

describe("carcasa: página ↔ menú ↔ ayuda ↔ asistente", () => {
  it("son 15 asistentes (usuarios y roles comparten el suyo)", () => {
    expect(chats).toHaveLength(15)
  })

  it.each(routes)("%s tiene menú, ayuda y asistente, propios o de su pantalla", (route) => {
    expect(problems(route)).toEqual([])
  })

  it.each(["/products/categories", "/products/import", "/products/[id]", "/offers/import", "/settings/users/[id]"])(
    "una subpágina como %s vale sin entrada de menú",
    (route) => expect(problems(route)).toEqual([]),
  )

  it.each(["/huerfana", "/huerfana/import", "/productsx"])("una página huérfana como %s no vale, tampoco por colgar de `/`", (route) => {
    expect(problems(route)).toEqual(["ni está en el menú ni cuelga de una pantalla que lo esté"])
  })

  it("el menú no enlaza a páginas que no existen ni repite", () => {
    const hrefs = NAV.map((n) => n.href)
    expect(hrefs.filter((h) => !routes.includes(h))).toEqual([])
    expect(new Set(hrefs).size).toBe(hrefs.length)
  })

  it("hay ayuda para cada ámbito y ninguna de más", () => {
    expect(Object.keys(HELP).sort()).toEqual(chats.map((c) => c.key).sort())
  })

  it("los grupos son los del plan y ninguno está vacío", () => {
    expect(NAV_GROUPS).toEqual(["Inicio", "Mercado", "Nuestra tienda", "Datos", "IA", "Ajustes"])
    expect([...new Set(NAV.map((n) => n.group))]).toEqual(NAV_GROUPS)
  })

  it("cada entrada declara nombre, icono y permiso (recurso.accion, o null si no hace falta)", () => {
    for (const n of NAV) {
      expect(n.label, n.href).not.toBe("")
      expect(n.icon, n.href).toBeTruthy()
      expect(n.permission === null || /^[a-z]+\.[a-z]+$/.test(n.permission), n.href).toBe(true)
    }
  })

  it("`ready` es false justo en las páginas que aún son un aviso", () => {
    for (const n of NAV) {
      const source = readFileSync(join(APP, n.href, "page.tsx"), "utf8")
      expect(n.ready, n.href).toBe(!source.includes("PagePlaceholder"))
    }
  })
})
