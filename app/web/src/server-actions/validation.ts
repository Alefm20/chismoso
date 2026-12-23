// Validación de entrada de las server actions (son endpoints públicos del
// servidor Next). Sin zod: en este proyecto zod solo llega como dependencia
// transitiva de desarrollo (eslint), así que no está garantizado en producción.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const INVALID_PARAMS = "Parámetros no válidos"

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value)
}

export function isOptionalString(value: unknown, max: number): value is string | undefined {
  return value === undefined || (typeof value === "string" && value.length <= max)
}

export function isOneOf<T extends string>(value: unknown, options: readonly T[]): value is T {
  return typeof value === "string" && (options as readonly string[]).includes(value)
}

// Solo se redirige el navegador a la pantalla de consentimiento de Google.
export function isGoogleConsentUrl(url: unknown): url is string {
  if (typeof url !== "string") return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === "https:" && parsed.hostname === "accounts.google.com"
  } catch {
    return false
  }
}
