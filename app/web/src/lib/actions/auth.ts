"use server"
// Entrar, salir, recuperar la contraseña y aceptar una invitación. Son las únicas
// acciones que funcionan sin sesión. No escribir aquí en el registro: pasan
// contraseñas y tokens de un solo uso.
import { headers } from "next/headers"
import { errorBodyMessage, errorCode, errorFields, LINK_IS_SPENT } from "@/lib/api/api-errors"
import { publicApi } from "@/lib/api/client"
import { signOut } from "@/lib/session/auth"
import { revokeSession } from "@/lib/session/revoke"
import { safeInternalPath } from "@/lib/session/safe-path"
import { trySignIn } from "@/lib/session/sign-in"
import { validateForm, type FormState } from "./validate"

const RETRY = "No hemos podido completarlo. Prueba otra vez en un momento."
const RETRY_LINK = "No hemos podido completarlo. Prueba otra vez con este mismo enlace: sigue valiendo."
const NEW_PASSWORD = { required: true, minLength: 8, maxLength: 200 }

const SIGN_IN_ERROR = {
  // El mismo texto exista o no el correo.
  rechazado: "El correo o la contraseña no son correctos.",
  limite: "Demasiados intentos. Espera unos minutos y vuelve a probar.",
  fallo: RETRY,
}

/** Lo escrito en esos campos, para devolverlo con el fallo. Solo estos dos: nunca una contraseña ni un token. */
function typed(form: FormData, ...names: ("email" | "name")[]): FormState["values"] {
  return Object.fromEntries(names.map((n) => [n, String(form.get(n) ?? "").slice(0, 320)]))
}

export async function loginAction(_prev: FormState, form: FormData): Promise<FormState> {
  const v = validateForm(form, { email: { required: true, email: true }, password: { required: true, maxLength: 200 } })
  const values = typed(form, "email")
  if (!v.ok) return { error: null, fieldErrors: v.errors, values }
  const failure = await trySignIn(v.values.email, v.values.password)
  return failure ? { error: SIGN_IN_ERROR[failure], values } : { error: null, redirectTo: safeInternalPath(form.get("callbackUrl")) }
}

/** Cierra la sesión en la API, borra la cookie y devuelve la ruta que debe abrir el navegador. */
export async function logoutAction(): Promise<string> {
  const revoked = await revokeSession((await headers()).get("cookie"))
  await signOut({ redirect: false })
  return `/login?salida=${revoked ? "1" : "parcial"}`
}

export async function requestResetAction(_prev: FormState, form: FormData): Promise<FormState> {
  const v = validateForm(form, { email: { required: true, email: true } })
  const values = typed(form, "email")
  if (!v.ok) return { error: null, fieldErrors: v.errors, values }
  try {
    const { error } = await publicApi().POST("/auth/password-reset", { body: { email: v.values.email } })
    if (error) return { error: RETRY, values }
  } catch {
    return { error: RETRY, values }
  }
  return {
    error: null,
    success: "Petición recibida. Si ese correo tiene cuenta, quien administra los usuarios la verá y te pasará un enlace para elegir otra contraseña.",
  }
}

/** Error de una acción con enlace de un solo uso: dice si hay que pedir otro o si se puede repetir. */
function linkFailure(error: unknown): FormState {
  const code = errorCode(error)
  if (code && LINK_IS_SPENT.includes(code)) return { error: errorBodyMessage(error), spent: true }
  const fieldErrors = errorFields(error)
  if (code === "PASSWORD_REQUIRED" || code === "RATE_LIMITED" || Object.keys(fieldErrors).length) return { error: errorBodyMessage(error), fieldErrors }
  return { error: RETRY_LINK }
}

export async function confirmResetAction(_prev: FormState, form: FormData): Promise<FormState> {
  const v = validateForm(form, { token: { required: true }, password: NEW_PASSWORD, confirm: { required: true, sameAs: "password" } })
  if (!v.ok) return { error: null, fieldErrors: v.errors }
  try {
    const { error } = await publicApi().POST("/auth/password-reset/confirm", { body: { token: v.values.token, password: v.values.password } })
    if (error) return linkFailure(error)
  } catch {
    return { error: RETRY_LINK }
  }
  return { error: null, redirectTo: "/login?reset=1" }
}

export async function acceptInvitationAction(_prev: FormState, form: FormData): Promise<FormState> {
  const needsAccount = form.get("needsAccount") === "1"
  const optional = { token: { required: true }, email: {}, name: {}, password: {}, confirm: {} }
  const v = validateForm(
    form,
    needsAccount ? { ...optional, name: { required: true, maxLength: 120 }, password: NEW_PASSWORD, confirm: { required: true, sameAs: "password" } } : optional,
  )
  const values = typed(form, "name")
  if (!v.ok) return { error: null, fieldErrors: v.errors, values }
  const { token, email, name, password } = v.values
  try {
    const { error } = await publicApi().POST("/auth/invitations/accept", { body: { token, ...(needsAccount ? { name, password } : {}) } })
    if (error) return { ...linkFailure(error), values }
  } catch {
    return { error: RETRY_LINK, values }
  }
  // La cuenta ya está: si solo falla entrar, que entre por la puerta normal.
  const entered = needsAccount && email !== "" && (await trySignIn(email, password)) === null
  return { error: null, redirectTo: entered ? "/" : "/login?invitacion=1" }
}
