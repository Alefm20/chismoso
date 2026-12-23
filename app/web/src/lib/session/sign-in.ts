import { CredentialsSignin } from "@auth/core/errors"
import { signIn } from "./auth"

/**
 * Entra desde el servidor y emite la cookie. Null si ha entrado; si no, «rechazado»
 * (correo o contraseña), «limite» (demasiados intentos) o «fallo» (nuestro).
 */
export async function trySignIn(email: string, password: string): Promise<null | "rechazado" | "limite" | "fallo"> {
  try {
    await signIn("credentials", { email, password, redirect: false })
    return null
  } catch (err) {
    if (!(err instanceof CredentialsSignin)) return "fallo"
    return err.code === "rate_limited" ? "limite" : "rechazado"
  }
}
