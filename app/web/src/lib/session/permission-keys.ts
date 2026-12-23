/**
 * Claves recurso.accion. Espejo de PermissionRegistry de la API
 * (app/api/src/core/auth/permission-registry.ts), que es la fuente única;
 * permissions.test.tsx comprueba que coinciden. Sin "use client": lo usan también
 * las páginas de servidor.
 */
export const PERMISSION_KEYS = [
  "empresa.ver",
  "empresa.editar",
  "usuarios.ver",
  "usuarios.gestionar",
  "roles.ver",
  "roles.gestionar",
  "auditoria.ver",
  "catalogo.ver",
  "catalogo.editar",
  "catalogo.maestro",
  "tasas.ver",
  "tasas.editar",
  "competidores.ver",
  "competidores.editar",
  "contactos.ver",
  "ofertas.ver",
  "ofertas.editar",
  "canales.ver",
  "canales.gestionar",
  "estrategias.ver",
  "estrategias.aprobar",
  "ejecuciones.ver",
  "ejecuciones.lanzar",
  "tienda.ver",
  "tienda.configurar",
  "estudio.ver",
  "avisos.ver",
  "cerebro.ver",
  "cerebro.editar",
  "ia.usar",
  "ia.aprobar",
  "ia.configurar",
] as const

export type Permission = (typeof PERMISSION_KEYS)[number]

export function isPermission(key: string): key is Permission {
  return (PERMISSION_KEYS as readonly string[]).includes(key)
}
