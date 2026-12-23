import { PLUGIN_DENIED_PERMISSIONS } from '../../../core/auth/permission-registry.js';
import type { AutonomyPolicies } from '../../../core/system-settings/system-settings.schemas.js';
import type { ToolDef } from './tool-def.js';

/**
 * De `tools`, las que el asistente puede usar por esta persona: ella tiene el permiso,
 * no está vetado al asistente y la política de autonomía de la empresa no la reserva
 * a las personas (EXTERNAL). No es la única barrera: la API comprueba cada llamada.
 */
export function allowedTools(tools: readonly ToolDef[], permissions: ReadonlySet<string>, policies?: AutonomyPolicies): ToolDef[] {
  return tools.filter(
    ({ permission, action }) =>
      (permission === null || (permissions.has(permission) && !PLUGIN_DENIED_PERMISSIONS.has(permission))) &&
      (action === undefined || (policies !== undefined && policies[action] !== 'EXTERNAL')),
  );
}
