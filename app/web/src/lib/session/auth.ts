import NextAuth from "next-auth"
import { authConfig } from "./auth-config"

// `auth()` no se exporta a propósito: vuelve a firmar la cookie en cada lectura (y, con
// auth-config.ts, la borraría). Para leer la sesión, readSession (token.ts) o getMe (server.ts).
export const { handlers, signIn, signOut } = NextAuth(authConfig)
