import type { PermissionKey } from '../../../core/auth/permission-registry.js';
import type { ActionType } from '../../../core/system-settings/system-settings.schemas.js';

// read: consulta · write: crea o modifica datos reversibles ·
// destructive: borra · external: contacta o envía (nunca por el chat).
export type ToolRisk = 'read' | 'write' | 'destructive' | 'external';

export interface ToolDef {
  id: string;
  risk: ToolRisk;
  // Frase para el prompt del ámbito: qué hace, en una línea.
  summary: string;
  // true: antes de ejecutarla hay que proponer y recibir aceptación (DEC-044).
  acceptance: boolean;
  // Permiso que necesita la persona, el mismo que piden sus rutas de la API; null si
  // ninguno. Sin él la tool no se le ofrece (allowed-tools.ts) y la API responde 403.
  permission: PermissionKey | null;
  // Tipo de acción de la política de autonomía que la gobierna. Sin él, ninguna.
  action?: ActionType;
}
