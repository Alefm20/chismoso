import NextAuth from "next-auth"
import { authConfig } from "./auth-config"

// `auth()` no se exporta a propósito: renueva la cookie en cada lectura. Para leer la
// sesión, readSession (token.ts) o getMe (server.ts).
export const { handlers, signIn, signOut } = NextAuth(authConfig)
