/** Enlace para volver a entrar y seguir en la misma pantalla. Abrirlo con una carga completa (`<a>`). */
export const loginHref = (path: string | null) => `/login?caducada=1${path && path !== "/" ? `&callbackUrl=${encodeURIComponent(path)}` : ""}`
