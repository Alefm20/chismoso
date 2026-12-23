import { afterEach, describe, expect, it, vi } from "vitest"
import { GET } from "./route"

const A = "11111111-1111-4111-8111-111111111111"
const B = "22222222-2222-4222-8222-222222222222"
const call = (id: string, artifactId: string) =>
  GET(new Request("http://x"), { params: Promise.resolve({ id, artifactId }) })

afterEach(() => vi.unstubAllGlobals())

describe("GET /api/applications/[id]/artifacts/[artifactId]/file", () => {
  it("rechaza ids que no son UUID sin llamar a la API", async () => {
    const f = vi.fn()
    vi.stubGlobal("fetch", f)
    expect((await call("../x", B)).status).toBe(400)
    expect((await call(A, "..")).status).toBe(400)
    expect(f).not.toHaveBeenCalled()
  })

  it("reenvía con la clave del servidor y devuelve el PDF como descarga", async () => {
    const f = vi.fn().mockResolvedValue(
      new Response("%PDF-1.4", { headers: { "content-type": "application/pdf", "content-disposition": 'attachment; filename="cv.pdf"' } }),
    )
    vi.stubGlobal("fetch", f)
    const res = await call(A, B)
    expect(f.mock.calls[0][0]).toContain(`/applications/${A}/artifacts/${B}/file`)
    expect(f.mock.calls[0][1].headers).toHaveProperty("X-Client-Key")
    expect(res.headers.get("content-type")).toBe("application/pdf")
    expect(res.headers.get("content-disposition")).toContain("cv.pdf")
    expect(res.headers.get("x-content-type-options")).toBe("nosniff")
  })

  it("propaga el estado de error de la API", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x", { status: 409 })))
    expect((await call(A, B)).status).toBe(409)
  })
})
