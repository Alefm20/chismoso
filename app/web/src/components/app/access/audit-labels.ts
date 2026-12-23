// Nombres en español de los códigos del registro. Uno que falte se enseña tal cual.
export const ACTION_LABEL: Record<string, string> = {
  "sesion.cerrar": "Cerró su sesión",
  "usuarios.invitar": "Invitó a una persona",
  "invitaciones.aceptar": "Aceptó una invitación",
  "usuarios.editar": "Cambió una cuenta",
  "usuarios.enlace_recuperacion": "Dio un enlace de contraseña",
  "usuarios.pedir_recuperacion": "Alguien pidió recuperar su contraseña",
  "usuarios.cambiar_contrasena": "Cambió su contraseña",
  "roles.crear": "Creó un rol",
  "roles.editar": "Cambió un rol",
  "roles.archivar": "Archivó un rol",
  "empresa.editar": "Cambió los datos de la empresa",
  "system_settings.updated": "Cambió la configuración del agente",
  "system_settings.kill_switch_on": "Activó la parada de emergencia",
  "system_settings.kill_switch_off": "Desactivó la parada de emergencia",
  "agent_plan.approved": "Aprobó un plan",
  "agent_plan.rejected": "Rechazó un plan",
  "agent_plan.cancelled": "Canceló un plan",
  "competidores.crear": "Creó una competencia",
  "competidores.editar": "Cambió los datos de una competencia",
  "competidores.archivar": "Archivó una competencia",
  "competidores.contacto.crear": "Añadió un contacto",
  "competidores.contacto.editar": "Cambió un contacto",
  "competidores.contacto.archivar": "Archivó un contacto",
  "contactos.leer": "Vio contactos",
  "canales.crear": "Creó un canal",
  "canales.editar": "Cambió o recuperó un canal",
  "canales.archivar": "Archivó un canal",
  "ofertas.crear": "Anotó una oferta",
  "ofertas.editar": "Cambió una oferta",
  "ofertas.archivar": "Archivó una oferta",
  "ofertas.emparejar.confirmar": "Confirmó la marca y modelo de una oferta",
  "ofertas.emparejar.rechazar": "Descartó una sugerencia para una oferta",
  "ofertas.emparejar.elegir": "Eligió a mano la marca y modelo de una oferta",
  "ofertas.emparejar.sugerir": "Buscó sugerencias para emparejar",
  "ofertas.importar.vista_previa": "Subió un Excel de precios para revisarlo",
  "ofertas.importar": "Importó un Excel de precios",
  "assistant.session.created": "Empezó una conversación",
  "assistant.session.deleted": "Borró una conversación",
  "assistant.message": "Escribió al asistente",
  "assistant.proposal.created": "Propuso una acción",
  "assistant.proposal.confirmed": "Confirmó una acción",
  "assistant.proposal.rejected": "Rechazó una acción",
  "assistant.proposal.failed": "Una acción no se pudo hacer",
}
export const ENTITY_LABEL: Record<string, string> = {
  tenant: "Empresa",
  user: "Persona",
  membership: "Acceso de una persona",
  invitation: "Invitación",
  role: "Rol",
  competitor: "Competencia",
  offer: "Oferta",
  offer_product_match: "Marca y modelo de una oferta",
  import_preview: "Importación de un archivo",
  source_channel: "Canal",
  AgentRun: "Ejecución del agente",
  AgentGoal: "Objetivo",
  AgentPlan: "Plan",
  AssistantSession: "Conversación",
  ActionProposal: "Propuesta del asistente",
  Notification: "Aviso",
  SystemSettings: "Configuración",
}
export const ORIGIN_LABEL = { WEB: "La web", ASISTENTE: "El asistente", SISTEMA: "El sistema" } as const
export const ACTOR_LABEL = { PERSON: "Persona", AGENT: "Agente", SYSTEM: "Sistema" } as const

const FIELD_LABEL: Record<string, string> = {
  name: "Nombre",
  email: "Correo",
  roleId: "Rol",
  roleName: "Rol",
  status: "Cuenta",
  permissions: "Permisos",
  expiresAt: "Caduca",
  killSwitch: "Parada de emergencia",
  timezone: "Zona horaria",
  country: "País",
  baseCurrency: "Moneda",
  website: "Web",
  province: "Provincia",
  channels: "Dónde vende",
  categories: "Qué vende",
  brands: "Marcas",
  payment: "Pago",
  delivery: "Entrega",
  warranty: "Garantía",
}

export type Change = { key: string; label: string; before: string; after: string }

const asRecord = (v: unknown) => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {})

function show(value: unknown): string {
  if (value === null || value === undefined || value === "") return "—"
  if (typeof value === "boolean") return value ? "Sí" : "No"
  if (Array.isArray(value) && value.every((v) => typeof v !== "object")) return value.length ? value.join(", ") : "Ninguno"
  return typeof value === "object" ? JSON.stringify(value) : String(value)
}

/** Lo que cambió entre antes y después, campo a campo. */
export function changesOf(before: unknown, after: unknown): Change[] {
  const [b, a] = [asRecord(before), asRecord(after)]
  return [...new Set([...Object.keys(b), ...Object.keys(a)])]
    .filter((k) => JSON.stringify(b[k]) !== JSON.stringify(a[k]))
    .map((key) => ({ key, label: FIELD_LABEL[key] ?? key, before: show(b[key]), after: show(a[key]) }))
}
