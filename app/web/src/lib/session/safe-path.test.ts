import { describe, expect, it } from "vitest"
import { safeInternalPath } from "./safe-path"

describe("destino tras entrar", () => {
  it.each(["/", "/products", "/agent?tab=planes", "/settings/users#x"])("acepta la ruta interna %s", (path) => {
    expect(safeInternalPath(path)).toBe(path)
  })

  it.each([
    "https://evil.test", "//evil.test", "/\\evil.test", "\\\\evil.test", "/\t/evil.test", "/\n/evil.test", "javascript:alert(1)",
    "evil.test", "", null, undefined, 3, "/a/../..//evil.test", "/.//evil.test",
  ])("%j no sale de la app", (raw) => {
    const path = safeInternalPath(raw)
    expect(new URL(path, "http://app.test").origin).toBe("http://app.test")
    expect(path.startsWith("//")).toBe(false)
    expect(path).not.toMatch(/evil/)
  })

  it("no vuelve a las pantallas de acceso ni a rutas que no son pantallas", () => {
    for (const p of ["/login", "/login?x=1", "/invitacion?token=a", "/recuperar/confirmar?token=a", "/api/agent-plans", "/auth/signout"])
      expect(safeInternalPath(p)).toBe("/")
  })
})
