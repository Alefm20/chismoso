// @vitest-environment node
import { readdirSync } from "node:fs"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { TEST_SECRET } from "@/lib/session/session.test-data"

// Las server actions son endpoints públicos: ninguna llama a la API sin sesión. Las
// de acceso (lib/actions/auth.ts) son las únicas pensadas para usarse sin ella.
vi.mock("next/headers", () => ({ headers: async () => new Headers() }))
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }))

const NOT_ACTIONS = ["validation.ts", "result.ts"]
const files = readdirSync(__dirname).filter((f) => /\.tsx?$/.test(f) && !f.includes(".test") && !NOT_ACTIONS.includes(f))
const ID = "3f0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22"

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("AUTH_URL", "http://localhost:3000")
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

it.each(files)("%s: sin sesión no se llama a la API", async (file) => {
  const fetchMock = vi.fn(async () => Response.json({ secreto: true }))
  vi.stubGlobal("fetch", fetchMock)
  const mod = (await import(join(__dirname, file))) as Record<string, (...args: unknown[]) => Promise<unknown>>
  for (const [name, action] of Object.entries(mod)) {
    if (typeof action !== "function") continue
    const outcome = await action(ID, 1, {}).then(
      (r) => ({ r, digest: null as string | null }),
      (e: { digest?: string }) => ({ r: null, digest: e.digest ?? String(e) }),
    )
    // Con parámetros que no valen, algunas contestan antes de mirar la sesión.
    if (outcome.digest !== null) expect(outcome.digest, name).toMatch(/NEXT_REDIRECT.*\/login/)
    else expect(outcome.r, name).toMatchObject({ error: expect.any(String) })
  }
  expect(fetchMock).not.toHaveBeenCalled()
})

describe("server actions", () => {
  it("se encuentran los archivos", () => expect(files).toContain("access.ts"))
})
