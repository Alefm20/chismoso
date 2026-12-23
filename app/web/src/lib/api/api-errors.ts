// Textos en español de los errores de la API, por su `reason` o por su `error.code`.

export const REASON_TEXT: Record<string, string> = {
  kill_switch:
    "La parada de emergencia está activa: no se ejecuta nada hasta que la desactives en Configuración › Parada de emergencia.",
}

export const CODE_TEXT: Record<string, string> = {
  UNAUTHENTICATED: "Tu sesión ha caducado. Vuelve a entrar.",
  FORBIDDEN: "No tienes permiso para hacer esto. Pídeselo a quien administra los usuarios.",
  NO_TENANT: "Tu cuenta no pertenece a ninguna empresa activa.",
  TENANT_FORBIDDEN: "No perteneces a esa empresa.",
  TENANT_REQUIRED: "Tu cuenta está en varias empresas y todavía no se puede elegir con cuál trabajar.",
  RATE_LIMITED: "Demasiados intentos. Espera unos minutos y vuelve a probar.",
  VALIDATION_ERROR: "Revisa los datos: hay alguno que no vale.",
  INTERNAL_ERROR: "Algo ha fallado en el servidor. Prueba otra vez en un momento.",
  ALREADY_MEMBER: "Esa persona ya tiene acceso.",
  CANNOT_MODIFY_SELF: "Esto no se puede hacer sobre tu propia cuenta. Pídeselo a otra persona que gestione usuarios.",
  CURRENT_PASSWORD_INVALID: "La contraseña actual no es correcta.",
  LAST_OWNER: "Es la única persona con el rol Dueño: da antes ese rol a otra.",
  MEMBER_ABOVE_ACTOR: "Esa persona tiene permisos que tú no tienes: no puedes cambiar su cuenta.",
  MEMBER_NOT_ACTIVE: "La cuenta de esa persona no está activa.",
  MEMBER_OF_OTHER_TENANT: "Esa persona también está en otra empresa: no puedes darle un enlace desde aquí.",
  OWN_ROLE: "No puedes cambiar el rol que tienes tú.",
  ROLE_ABOVE_ACTOR: "Ese rol tiene permisos que tú no tienes: no puedes darlo ni cambiarlo.",
  ROLE_EXISTS: "Ya hay un rol con ese nombre. Elige otro.",
  ROLE_IN_USE: "Hay personas con este rol: cámbialas antes a otro.",
  ROLE_INVALID: "Ese rol ya no existe. Recarga la página y elige otro.",
  ROLE_TEMPLATE_READONLY: "Los roles de fábrica no se pueden cambiar. Crea un rol propio.",
  INVITATION_INVALID: "Esta invitación no existe. Comprueba que has copiado el enlace entero.",
  INVITATION_USED: "Esta invitación ya se usó o se retiró. Pide otra.",
  INVITATION_EXPIRED: "Esta invitación ha caducado. Pide otra.",
  PASSWORD_REQUIRED: "Elige una contraseña para crear tu cuenta.",
  USER_DISABLED: "Tu cuenta está desactivada. Habla con quien administra los usuarios.",
  RESET_TOKEN_INVALID: "Este enlace no vale: ya se usó o ha caducado. Pide otro.",
  // FX_DATE_RANGE no está: el texto de la API ya dice qué fechas se admiten.
  FX_PRINCIPAL_ONLY: "Las tasas solo las carga la empresa principal. Desde la tuya puedes elegir cuál se usa.",
  FX_RATE_EXISTS: "Ya hay una tasa de esa moneda para ese día. Búscala en la lista y corrígela.",
  FX_OPPOSITE_DIRECTION: "Esta serie ya guarda esas dos monedas en el sentido contrario.",
  FX_CUP_ORIGIN: "Las tasas se cargan en CUP: escribe cuántos CUP vale 1 unidad de la otra moneda.",
  FX_NO_SERIES: "No hay una serie de tasas elegida para esto, o ya no se usa. Elige otra.",
  FX_NO_RATE: "No hay ninguna tasa para esa fecha ni para antes.",
  FX_INVALID_DATE: "La fecha no vale.",
  FX_INVALID_AMOUNT: "El importe no vale.",
  FX_IMPORT_COLUMNS: "El archivo tiene que tener las columnas fecha, desde, hasta y tasa, una vez cada una.",
  FX_IMPORT_EMPTY: "El archivo no tiene ninguna fila con datos.",
  FX_IMPORT_TOO_LARGE: "El archivo tiene más de 5000 filas. Divídelo en varios.",
  PRINCIPAL_ONLY: "Las categorías, las marcas y los modelos son comunes a todas las empresas: solo los cambia la empresa principal.",
  SKU_EXISTS: "Ya tienes un producto con ese SKU.",
  MASTER_EXISTS: "Esa marca y modelo ya existe.",
  MASTER_INVALID: "Esa marca y modelo ya no está disponible. Elige otra.",
  ATTRIBUTES_INVALID: "Revisa los datos del modelo: hay alguno que no vale.",
  CATEGORY_ARCHIVED: "Ya hubo una categoría con ese nombre y está archivada. Pide a quien administra el catálogo que la recupere, o usa otro nombre.",
  CATEGORY_EXISTS: "Ese nombre ya es de otra categoría en este mismo nivel, o lo fue antes de cambiarle el nombre. Elige otro.",
  CATEGORY_HAS_PRODUCTS: "Esta categoría, o una de las que tiene dentro, todavía tiene modelos. Pásalos a otra categoría o archívalos antes.",
  CATEGORY_INVALID: "Esa categoría ya no existe. Recarga la página y elige otra.",
  CATEGORY_PARENT_INVALID: "La categoría en la que querías crearla ya no existe. Recarga la página.",
  MARKET_INVALID: "Ese tipo de producto ya no existe. Recarga la página.",
  MARKET_SCHEMA_INVALID: "Los datos que se piden de este tipo de producto están mal configurados. Avisa a quien administra Chismoso.",
  PAYLOAD_TOO_LARGE: "El archivo pasa del tamaño máximo. Divídelo en varios.",
  IMPORT_FILE_REQUIRED: "No llegó el archivo. Vuelve a elegirlo.",
  IMPORT_NO_HEADER: "No encontramos la fila de títulos. Tiene que haber una columna Nombre y otra SKU o Stock.",
  IMPORT_TOO_MANY_ROWS: "El archivo tiene más de 5000 filas. Divídelo en varios.",
  IMPORT_EMPTY: "No hay ningún producto nuevo que importar.",
  IMPORT_CONFLICT: "El catálogo ha cambiado desde la vista previa, así que no se importó nada. Vuelve a subir el archivo.",
  IMPORT_TOO_LARGE: "El archivo es demasiado grande. Divídelo en varios.",
  IMPORT_INVALID_FILE: "No se pudo abrir el archivo. Comprueba que es un Excel (.xlsx) sin contraseña.",
  IMPORT_UNREADABLE: "No se pudo leer el Excel. Copia solo los datos en un libro nuevo y vuelve a subirlo.",
  OFFER_PRICE_INVALID: "El precio no vale: tiene que ser mayor que cero.",
  OFFER_CURRENCY_INVALID: "Elige la moneda del precio.",
  OFFER_DATE_INVALID: "La fecha no vale.",
  // OFFER_DATE_RANGE no está: el texto de la API ya dice qué fechas se admiten.
  OFFER_EXISTS: "Esa oferta ya está anotada en ese canal.",
  CHANNEL_INVALID: "Ese canal ya no existe. Elige otro.",
  CHANNEL_EXISTS: "Ya hay un canal con esa dirección.",
  COMPETITOR_INVALID: "Esa competencia ya no existe o está archivada. Elige otra.",
  CONTACT_EMPTY: "El contacto se quedaría vacío. Si ya no sirve, archívalo.",
  CONTACTS_NOT_CONFIGURED: "No se pueden guardar ni ver contactos: falta configurar su cifrado en el servidor. Avisa a quien administra Chismoso. Lo demás funciona.",
  CONTACTS_UNREADABLE: "No se puede leer un contacto: se guardó con otra clave de cifrado o está dañado. Avisa a quien administra Chismoso. Lo demás funciona.",
  BAD_URL: "Esa dirección no es una web que se pueda abrir. Cópiala entera del navegador, con https://.",
  DENIED_SITE: "Las condiciones de ese sitio prohíben que lo lean programas, así que Chismoso no lo lee. Puedes anotar sus precios a mano.",
  ROBOTS: "Esta web pide que no la lean programas (robots.txt) y Chismoso lo respeta. Puedes anotar sus precios a mano.",
  BLOCKED: "Esta web bloquea la lectura automática y no se insiste. Puedes anotar sus precios a mano.",
  READ_FAILED: "No se pudo abrir la web. Comprueba que la dirección está bien y que se abre en tu navegador.",
  PARSE: "La web se abrió, pero no se entiende lo que devuelve. Prueba con la página donde salen los productos.",
  SITE_BUSY: "Ya se está leyendo esa web. Espera a que termine y prueba otra vez.",
  READER_BUSY: "Hay otras lecturas en marcha. Prueba otra vez en un momento.",
  TOO_MANY_PAGES: "Se han leído muchas páginas de prueba en la última hora. Espera un rato.",
  TOO_MANY_TESTS: "Se han hecho muchas pruebas seguidas. Espera un rato.",
  TEST_IN_PROGRESS: "Esta versión ya se está probando.",
  RECIPE_NOT_TESTED: "Esta versión no tiene una prueba correcta: pruébala antes de aprobarla.",
  RECIPE_TEST_OLD: "La prueba tiene más de 7 días y la web puede haber cambiado. Pruébala otra vez antes de aprobar.",
  RECIPE_ACTIVE: "Esta versión ya es la que se usa.",
  RECIPE_RETIRED: "Esta versión se retiró. Recarga la página.",
  RECIPE_NOT_APPROVED: "Esta versión nunca se aprobó, así que no se puede volver a ella.",
  MATCH_NOT_PENDING: "Otra persona ya decidió sobre esta sugerencia.",
  // MATCH_EXISTS y MATCH_NOT_EQUIVALENT no están: la API dice con qué producto o por qué.
  KILL_SWITCH: "La parada de emergencia está activa: no se lee nada hasta que alguien la quite en Configuración.",
  CHANNEL_NOT_COLLECTED: "Este canal se anota a mano: no tiene lectura diaria.",
  CHANNEL_NOT_READY: "Este canal no se puede leer ahora: está en pausa, o falta aprobar cómo se lee.",
  NO_APPROVED_RECIPE: "Falta aprobar cómo se lee esta web. Sin eso no se puede reanudar.",
  SITE_BLOCKED_TODAY: "Esa web ya bloqueó una lectura hoy. Prueba mañana.",
  RUN_IN_PROGRESS: "Este canal ya se está leyendo.",
  RUN_FINISHED: "Esa lectura ya había terminado.",
  STORE_NOT_CONFIGURED: "La conexión con TioDomin no está configurada. Avisa a quien administra el servidor.",
  STORE_PRODUCT_LINKED: "Ese producto de TioDomin ya está unido a uno de los tuyos. Recarga la página.",
  STORE_COMBO: "Los combos de TioDomin no se crean como productos.",
  STORE_SYNC_RUNNING: "Ya se está leyendo la tienda.",
  IMPORT_BUSY: "Se están leyendo otros archivos. Prueba otra vez en un minuto.",
}

/** Con estos, el enlace de invitación o de contraseña ya no sirve. Con cualquier otro fallo sigue valiendo y se puede repetir. */
export const LINK_IS_SPENT: readonly string[] = ["INVITATION_INVALID", "INVITATION_USED", "INVITATION_EXPIRED", "USER_DISABLED", "RESET_TOKEN_INVALID"]

export function reasonMessage(reason: unknown): string | null {
  return typeof reason === "string" && reason in REASON_TEXT ? REASON_TEXT[reason] : null
}

const asRecord = (value: unknown) => (typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null)
const inner = (error: unknown) => asRecord(asRecord(error)?.error)

// Mensaje a mostrar para un cuerpo de error de la API: el texto del motivo o del código
// si lo conocemos; si no, el `message` de la API; si no, null.
export function errorBodyMessage(error: unknown): string | null {
  const body = asRecord(error)
  if (!body) return null
  const code = errorCode(error)
  const known = reasonMessage(body.reason) ?? (code ? CODE_TEXT[code] : null)
  if (known) return known
  if (Array.isArray(body.message)) return body.message.map(String).join(", ")
  if (typeof body.message === "string") return body.message
  const message = inner(error)?.message
  return typeof message === "string" ? message : null
}

export function errorReason(error: unknown): string | null {
  const reason = asRecord(error)?.reason
  return typeof reason === "string" ? reason : null
}

/** `error.code` de la API (p. ej. "ROLE_IN_USE"). */
export function errorCode(error: unknown): string | null {
  const code = inner(error)?.code
  return typeof code === "string" ? code : null
}

/** Lo que la API añade al error (p. ej. qué producto tiene ya ese SKU). */
export function errorDetails(error: unknown): Record<string, unknown> {
  return asRecord(inner(error)?.details) ?? {}
}

/** Primer mensaje de cada campo que la API no aceptó. */
export function errorFields(error: unknown): Record<string, string> {
  const fields = asRecord(asRecord(inner(error)?.details)?.fieldErrors) ?? {}
  return Object.fromEntries(Object.entries(fields).flatMap(([k, v]) => (Array.isArray(v) && v.length ? [[k, String(v[0])]] : [])))
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    // Motivo estable de la API (p. ej. "kill_switch"), si lo trae.
    public reason: string | null = null,
    public code: string | null = null,
    public fieldErrors: Record<string, string> = {},
    public details: Record<string, unknown> = {},
  ) {
    super(message)
    this.name = "ApiError"
  }
}

export function toApiError(status: number, body: unknown, fallback: string): ApiError {
  return new ApiError(status, errorBodyMessage(body) ?? fallback, errorReason(body), errorCode(body), errorFields(body), errorDetails(body))
}

/** Texto para la persona. Lo que no viene de la API no se enseña: no lo entendería. */
export function errorMessage(err: unknown): string {
  return err instanceof ApiError ? err.message : "Algo ha fallado. Prueba otra vez."
}

/** Lo que devuelve una server action al navegador (los errores lanzados no cruzan en producción). */
export type ActionResult<T> =
  | { data: T; error: null }
  | { data: null; error: string; status?: number; code?: string | null; fieldErrors?: Record<string, string>; details?: Record<string, unknown> }

/** En el navegador: el dato de una server action, o ApiError para useApiQuery y FormDialog. */
export function unwrapAction<T>(result: ActionResult<T>): T {
  if (result.error !== null) throw new ApiError(result.status ?? 0, result.error, null, result.code, result.fieldErrors, result.details)
  return result.data
}
