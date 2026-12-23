// @vitest-environment node
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { sourceFiles, SRC } from "@/lib/session/source-files.test-data"
import { TEST_SECRET } from "@/lib/session/session.test-data"

// Recorre src entero: un route handler nuevo entra aquí solo, esté donde esté. Si responde
// algo que no sea 401 sin sesión, o llama a la API, falla.

/** Los únicos sin sesión: los de Auth.js (tienen su propio test al lado). */
const PUBLIC_HANDLERS = ["app/auth/[...nextauth]/route.ts"]
const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const
const all = sourceFiles().filter((f) => /(^|\/)route\.[cm]?[jt]sx?$/.test(f))
const files = all.filter((f) => !PUBLIC_HANDLERS.includes(f))

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("AUTH_URL", "http://localhost:3000")
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe("route handlers", () => {
  it("se encuentran los archivos", () => {
    expect(files.length).toBeGreaterThanOrEqual(10)
    expect(all).toEqual(expect.arrayContaining(PUBLIC_HANDLERS))
  })

  it.each(files)("%s exige sesión en todos sus métodos", async (file) => {
    const fetchMock = vi.fn(async () => Response.json({ secreto: true }))
    vi.stubGlobal("fetch", fetchMock)
    const mod = (await import(join(SRC, file))) as Record<string, (req: Request, ctx: unknown) => Promise<Response>>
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
