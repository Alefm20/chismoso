// Auth.js: comprueba el correo y la contraseña en la API (POST /auth/login) y emite la
// cookie de sesión. La API descifra esa misma cookie con AUTH_SECRET
// (app/api/src/core/auth/session-token.ts): no cambiar su nombre ni su contenido.
import type { NextAuthConfig } from "next-auth"
import { CredentialsSignin } from "@auth/core/errors"
import Credentials from "@auth/core/providers/credentials"
import { apiBaseUrl, clientKeyHeader } from "@/lib/api/base"
import { clientIp } from "./client-ip"
import { isSecureSite, SESSION_TOKEN_VERSION, sessionCookieName } from "./token"

const SESSION_DAYS = 7

export class RateLimited extends CredentialsSignin {
  code = "rate_limited"
}

type LoginUser = { id: string; email: string; name: string | null; sessionVersion: number }

export const authConfig = {
  basePath: "/auth",
  trustHost: true,
  secret: process.env.AUTH_SECRET,
  session: { strategy: "jwt", maxAge: SESSION_DAYS * 24 * 60 * 60 },
  pages: { signIn: "/login", error: "/login" },
  useSecureCookies: isSecureSite(),
  cookies: {
    sessionToken: { name: sessionCookieName(), options: { httpOnly: true, sameSite: "lax", path: "/", secure: isSecureSite() } },
  },
  providers: [
    Credentials({
      credentials: { email: { type: "email" }, password: { type: "password" } },
      async authorize(credentials, request) {
        const { email, password } = credentials ?? {}
        if (typeof email !== "string" || typeof password !== "string" || !email || !password) return null
        const ip = clientIp(request.headers)
        const res = await fetch(`${apiBaseUrl()}/auth/login`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...clientKeyHeader() },
          body: JSON.stringify({ email, password, ...(ip ? { ip } : {}) }),
          cache: "no-store",
        })
        if (res.status === 429) throw new RateLimited()
        // 422: el correo o la contraseña no tienen la forma esperada. Para quien entra es lo mismo.
        if (res.status === 401 || res.status === 422) return null
        // Un fallo nuestro no puede parecer una contraseña mala.
        if (!res.ok) throw new Error(`POST /auth/login respondió ${res.status}`)
        return ((await res.json()) as { user: LoginUser }).user
      },
    }),
  ],
  callbacks: {
    // Solo lo que espera la API: ni correo ni nombre. `user` solo llega al entrar. Todo lo
    // demás (también trigger «update», que manda el navegador con los datos que quiera) deja
    // el token como estaba: si copiara su `sv`, una sesión anulada volvería a valer.
    jwt({ token, user }) {
      if (!user) return token
      return { userId: user.id, v: SESSION_TOKEN_VERSION, sv: (user as unknown as LoginUser).sessionVersion }
    },
    session: ({ session, token }) => ({ expires: session.expires, user: { id: token.userId as string } }),
  },
} satisfies NextAuthConfig
