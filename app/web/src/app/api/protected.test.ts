// @vitest-environment node
import { readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TEST_SECRET } from "@/lib/session/session.test-data"

// Recorre src/app/api: un route handler nuevo entra aquí solo. Si responde algo que
// no sea 401 sin sesión, o llama a la API, falla.
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), connection: vi.fn(async () => {}) }))

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return routeFiles(full)
    return /^route\.(ts|tsx|js|mjs)$/.test(name) ? [full] : []
  })
}
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const
const files = routeFiles(__dirname)

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("AUTH_URL", "http://localhost:3000")
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("route handlers del dashboard", () => {
  it("se encuentran los archivos", () => expect(files.length).toBeGreaterThanOrEqual(11))

  it.each(files.map((f) => [relative(__dirname, f), f]))("%s exige sesión en todos sus métodos", async (_name, file) => {
    const fetchMock = vi.fn(async () => Response.json({ secreto: true }))
    vi.stubGlobal("fetch", fetchMock)
    const mod = (await import(file)) as Record<string, (req: Request, ctx: unknown) => Promise<Response>>
    const methods = METHODS.filter((m) => m in mod)
    expect(methods.length).toBeGreaterThan(0)
    for (const method of methods) {
      for (const cookie of [undefined, "authjs.session-token=inventada", "__Secure-authjs.session-token=inventada"]) {
        const req = new Request("http://localhost:3000/api/x", {
          method,
          headers: { host: "localhost:3000", origin: "http://localhost:3000", "content-type": "application/json", ...(cookie ? { cookie } : {}) },
          ...(method === "GET" || method === "HEAD" ? {} : { body: "{}" }),
        })
        const res = await mod[method](req, { params: Promise.resolve({ id: "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22" }) })
        expect(res.status, `${method} ${cookie ?? "sin cookie"}`).toBe(401)
      }
    }
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
