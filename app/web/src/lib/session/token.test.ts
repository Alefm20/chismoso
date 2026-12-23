// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { decode } from "@auth/core/jwt"
import { readSession, sessionCookieName } from "./token"
import { ANA, sessionCookie, sessionToken, TEST_SECRET } from "./session.test-data"

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", TEST_SECRET)
  vi.stubEnv("AUTH_URL", "http://localhost:3000")
})
afterEach(() => vi.unstubAllEnvs())

describe("lectura de la cookie de sesión", () => {
  it("devuelve la persona y solo la cookie de sesión, sin las demás", async () => {
    const cookie = await sessionCookie()
    expect(await readSession(`tema=oscuro; ${cookie}; otra=1`)).toEqual({ userId: ANA, cookie })
  })

  it("sin cookie, con una ajena o con contenido que no es el nuestro no hay sesión", async () => {
    expect(await readSession(null)).toBeNull()
    expect(await readSession("tema=oscuro")).toBeNull()
    expect(await readSession("authjs.session-token=basura")).toBeNull()
    const other = await sessionToken({ userId: ANA, v: 1, sv: 1 }, "authjs.session-token", "otro-secreto-de-pruebas-0123456789abcdef")
    expect(await readSession(`authjs.session-token=${other}`)).toBeNull()
    for (const claims of [{ v: 1, sv: 1 }, { userId: ANA, v: 2, sv: 1 }, { userId: ANA, v: 1 }]) {
      expect(await readSession(`authjs.session-token=${await sessionToken(claims)}`)).toBeNull()
    }
  })

  it("con https usa la cookie __Secure- y no acepta la otra", async () => {
    vi.stubEnv("AUTH_URL", "https://chismoso.example.com")
    expect(sessionCookieName()).toBe("__Secure-authjs.session-token")
    expect(await readSession(await sessionCookie())).toBeNull()
  })

  it("sin un secreto de 32 caracteres no se da por buena ninguna sesión", async () => {
    const cookie = await sessionCookie()
    vi.stubEnv("AUTH_SECRET", "corto")
    await expect(readSession(cookie)).rejects.toThrow(/AUTH_SECRET/)
  })
})

describe("token que emite Auth.js", () => {
  it("lleva userId, v: 1 y sv, sin correo ni nombre, y cabe en una sola cookie", async () => {
    const { authConfig } = await import("./auth-config")
    const user = { id: ANA, email: "ana@example.com", name: "Ana", sessionVersion: 7 }
    const token = await authConfig.callbacks!.jwt!({ token: { name: "Ana", email: "ana@example.com" }, user } as never)
    expect(token).toEqual({ userId: ANA, v: 1, sv: 7 })
    const jwe = await sessionToken(token as Record<string, unknown>)
    // Auth.js trocea a partir de unos 3.900 caracteres.
    expect(jwe.length).toBeLessThan(1000)
    expect(await decode({ token: jwe, secret: TEST_SECRET, salt: "authjs.session-token" })).toMatchObject({ userId: ANA, v: 1, sv: 7 })
  })
})
