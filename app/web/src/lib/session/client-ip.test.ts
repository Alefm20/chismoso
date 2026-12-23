import { describe, expect, it } from "vitest"
import { clientIp } from "./client-ip"

const req = (xff?: string) => new Request("http://x", { headers: xff ? { "x-forwarded-for": xff } : {} })

describe("IP del navegador en el login", () => {
  it("sin proxy de confianza no se manda ninguna, aunque la petición diga una", () => {
    expect(clientIp(req("6.6.6.6"), false)).toBeUndefined()
  })
  it("con TRUSTED_PROXY usa la última de la cadena, que es la que añade el proxy", () => {
    expect(clientIp(req("6.6.6.6, 10.0.0.7"), true)).toBe("10.0.0.7")
    expect(clientIp(req("2001:db8::1"), true)).toBe("2001:db8::1")
  })
  it("si no es una IP, no se inventa", () => {
    expect(clientIp(req(), true)).toBeUndefined()
    expect(clientIp(req("no-es-una-ip"), true)).toBeUndefined()
  })
})
