// Única fuente de las claves
// recurso.acción. La usan los guards de la API, GET /api/permissions y, más
// adelante, el filtrado de tools del agente. Un test de integración comprueba
// que coincide con la tabla `permission` (que llena prisma/seed.ts).

export const PERMISSION_REGISTRY = [
  { key: 'empresa.ver', description: 'Ver los datos de la empresa', risk: 'BAJO' },
  { key: 'empresa.editar', description: 'Editar los datos de la empresa', risk: 'MEDIO' },
  { key: 'usuarios.ver', description: 'Ver usuarios del tenant', risk: 'BAJO' },
  { key: 'usuarios.gestionar', description: 'Invitar, desactivar y cambiar el rol de usuarios', risk: 'ALTO' },
  { key: 'roles.ver', description: 'Ver roles y permisos', risk: 'BAJO' },
  { key: 'roles.gestionar', description: 'Crear y editar roles', risk: 'ALTO' },
  { key: 'auditoria.ver', description: 'Consultar el registro de auditoría', risk: 'MEDIO' },
  { key: 'catalogo.ver', description: 'Ver el catálogo', risk: 'BAJO' },
  { key: 'catalogo.editar', description: 'Editar productos y SKU', risk: 'MEDIO' },
  { key: 'catalogo.maestro', description: 'Editar el catálogo maestro global (solo el tenant principal)', risk: 'ALTO' },
  { key: 'tasas.ver', description: 'Ver tasas de cambio', risk: 'BAJO' },
  { key: 'tasas.editar', description: 'Registrar tasas y elegir series', risk: 'MEDIO' },
  { key: 'competidores.ver', description: 'Ver competidores', risk: 'BAJO' },
  { key: 'competidores.editar', description: 'Editar competidores', risk: 'MEDIO' },
  { key: 'contactos.ver', description: 'Ver contactos cifrados de competidores (cada lectura se audita)', risk: 'ALTO' },
  { key: 'ofertas.ver', description: 'Ver ofertas del mercado', risk: 'BAJO' },
  { key: 'ofertas.editar', description: 'Corregir y emparejar ofertas', risk: 'MEDIO' },
  { key: 'canales.ver', description: 'Ver canales de recogida', risk: 'BAJO' },
  { key: 'canales.gestionar', description: 'Crear, pausar y archivar canales', risk: 'MEDIO' },
  { key: 'estrategias.ver', description: 'Ver estrategias de recogida', risk: 'BAJO' },
  { key: 'estrategias.aprobar', description: 'Aprobar y activar estrategias', risk: 'ALTO' },
  { key: 'ejecuciones.ver', description: 'Ver ejecuciones de recogida', risk: 'BAJO' },
  { key: 'ejecuciones.lanzar', description: 'Lanzar o cancelar ejecuciones', risk: 'MEDIO' },
  { key: 'tienda.ver', description: 'Ver la conexión con la tienda y la evolución de sus productos', risk: 'BAJO' },
  { key: 'tienda.configurar', description: 'Configurar la conexión con la tienda, leerla y unir productos', risk: 'MEDIO' },
  { key: 'estudio.ver', description: 'Ver el estudio de mercado y sus informes', risk: 'BAJO' },
  { key: 'avisos.ver', description: 'Ver los avisos y marcarlos como leídos', risk: 'BAJO' },
  { key: 'cerebro.ver', description: 'Ver y exportar la memoria de la empresa', risk: 'BAJO' },
  { key: 'cerebro.editar', description: 'Confirmar, corregir y reconstruir la memoria de la empresa', risk: 'MEDIO' },
  { key: 'ia.usar', description: 'Usar el asistente de IA', risk: 'BAJO' },
  { key: 'ia.aprobar', description: 'Aprobar propuestas de acción de la IA', risk: 'ALTO' },
  { key: 'ia.configurar', description: 'Configurar autonomía y presupuesto de IA', risk: 'ALTO' },
] as const;

export type PermissionKey = (typeof PERMISSION_REGISTRY)[number]['key'];

export const PERMISSION_KEYS: readonly PermissionKey[] = PERMISSION_REGISTRY.map((p) => p.key);

export function isPermissionKey(key: string): key is PermissionKey {
  return (PERMISSION_KEYS as readonly string[]).includes(key);
}

/**
 * Lo que el plugin del asistente no puede hacer nunca, sea cual sea el rol de la
 * persona por la que actúa: AuthGuard los quita de `req.ctx.permissions`.
 */
export const PLUGIN_DENIED_PERMISSIONS: ReadonlySet<string> = new Set<PermissionKey>([
  'usuarios.gestionar', 'roles.gestionar', 'empresa.editar', 'ia.aprobar', 'ia.configurar',
  'estrategias.aprobar', 'catalogo.maestro', 'tienda.configurar', 'contactos.ver',
  'cerebro.editar',
]);
