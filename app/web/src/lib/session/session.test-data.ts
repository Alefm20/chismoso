// Sesiones de prueba: cookies cifradas igual que las de Auth.js, con un secreto inventado.
import { encode } from "@auth/core/jwt"

export const TEST_SECRET = "secreto-solo-para-tests-0123456789abcdef"
export const ANA = "11111111-1111-4111-8111-111111111111"
export const LUIS = "22222222-2222-4222-8222-222222222222"

export async function sessionToken(claims: Record<string, unknown> = { userId: ANA, v: 1, sv: 1 }, name = "authjs.session-token", secret = TEST_SECRET) {
  return encode({ token: claims, secret, salt: name, maxAge: 3600 })
}

/** Cabecera Cookie de una persona con sesión. */
export async function sessionCookie(userId = ANA) {
  return `authjs.session-token=${await sessionToken({ userId, v: 1, sv: 1 })}`
}

/** Lo que devuelve `cookies()` de Next para esas cabeceras. */
export const cookiesOf = (headers: Headers) => ({
  get(name: string) {
    const part = (headers.get("cookie") ?? "").split("; ").find((c) => c.startsWith(`${name}=`))
    return part === undefined ? undefined : { name, value: part.slice(name.length + 1) }
  },
})
