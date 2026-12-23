import { readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"
import { resolveScope, type AssistantScopeInfo } from "@/lib/api/assistant-types"
import { HELP, HELP_CONTENT } from "@/lib/help/help-content"
import { NAV, NAV_GROUPS } from "./nav.config"

// Contrato de la carcasa (DEC-122, REQ-110): toda página de (app) tiene entrada de
// menú, ayuda y un asistente propio (su carpeta en chat/ de la API).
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

// Las pantallas de detalle (`/products/[id]`) no van al menú: usan lo de su pantalla.
const routes = pageRoutes(APP).filter((r) => !r.includes("["))

const field = (text: string, name: string) => JSON.parse(new RegExp(`^${name}: (.+)$`, "m").exec(text)![1])
const chats: AssistantScopeInfo[] = readdirSync(CHAT)
  .filter((d) => statSync(join(CHAT, d)).isDirectory())
  .map((dir) => {
    const text = readFileSync(join(CHAT, dir, "system-prompt.md"), "utf8")
    return { key: field(text, "key"), label: field(text, "label"), paths: field(text, "paths"), suggestions: [], tools: [] }
  })

describe("carcasa: página ↔ menú ↔ ayuda ↔ asistente", () => {
  it("son 16 páginas y 15 asistentes (usuarios y roles comparten el suyo)", () => {
    expect(routes).toHaveLength(16)
    expect(chats).toHaveLength(15)
  })

  it.each(routes)("%s tiene menú, ayuda y asistente propio", (route) => {
    const entries = NAV.filter((n) => n.href === route)
    expect(entries, "entrada de menú").toHaveLength(1)
    const [{ scope }] = entries
    expect(HELP_CONTENT[route], "ayuda").toBe(HELP[scope])
    expect(resolveScope(route, chats), "ámbito").toBe(scope)
    expect(chats.find((c) => c.key === scope)?.paths, "carpeta de chat").toContain(route)
  })

  it("el menú no enlaza a páginas que no existen ni repite", () => {
    expect(NAV.map((n) => n.href).sort()).toEqual([...routes].sort())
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
