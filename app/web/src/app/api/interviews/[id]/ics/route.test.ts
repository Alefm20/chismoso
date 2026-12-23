import { afterEach, describe, expect, it, vi } from "vitest"
import { GET } from "./route"

const ID = "11111111-1111-4111-8111-111111111111"
const call = (id: string) => GET(new Request("http://x/api/interviews/" + id + "/ics"), { params: Promise.resolve({ id }) })

afterEach(() => vi.unstubAllGlobals())

describe("GET /api/interviews/[id]/ics", () => {
  it("rechaza un id que no es UUID sin llamar a la API", async () => {
    const f = vi.fn()
    vi.stubGlobal("fetch", f)
    const res = await call("../../etc")
    expect(res.status).toBe(400)
    expect(f).not.toHaveBeenCalled()
  })
  it("reenvía con la clave del servidor y devuelve cuerpo y cabeceras de la API", async () => {
    const f = vi.fn().mockResolvedValue(
      new Response("BEGIN:VCALENDAR\r\nEND:VCALENDAR\r\n", {
        headers: { "content-type": "text/calendar; charset=utf-8", "content-disposition": 'attachment; filename="entrevista-acme-2026-12-10.ics"' },
      }),
    )
    vi.stubGlobal("fetch", f)
    const res = await call(ID)
    expect(f.mock.calls[0][0]).toContain(`/interviews/${ID}/ics`)
    expect(f.mock.calls[0][1].headers).toHaveProperty("X-Client-Key")
    expect(res.headers.get("content-type")).toBe("text/calendar; charset=utf-8")
    expect(res.headers.get("content-disposition")).toContain("entrevista-acme-2026-12-10.ics")
    expect(await res.text()).toContain("BEGIN:VCALENDAR")
  })
  it("propaga el estado de error de la API", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("x", { status: 404 })))
    expect((await call(ID)).status).toBe(404)
  })
})
