import { describe, expect, it } from "vitest"
import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"

const ROOTS = [__dirname, join(__dirname, "..", "event-peek")]
const FORBIDDEN = ["@/lib/api", "@/components/app", "@/server-actions"]

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f)
    return statSync(p).isDirectory() ? walk(p) : [p]
  })
}
const specifiers = (src: string) =>
  [...src.matchAll(/(?:from\s+|import\s*\(\s*|import\s+|require\(\s*)["']([^"']+)["']/g)].map((m) => m[1])

describe("AC12: kit reutilizable sin dominio", () => {
  const files = ROOTS.flatMap(walk).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
  it("encuentra archivos que revisar", () => expect(files.length).toBeGreaterThan(8))
  it("ningún archivo importa de lib/api, dashboard ni server-actions", () => {
    const bad = files.flatMap((f) =>
      specifiers(readFileSync(f, "utf8"))
        .filter((s) => FORBIDDEN.some((x) => s === x || s.startsWith(x + "/")) || /^(\.\.\/)+(lib\/api|components\/dashboard|server-actions)/.test(s))
        .map((s) => `${f}: ${s}`),
    )
    expect(bad).toEqual([])
  })
})
