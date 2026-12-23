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
  // Permiso `recurso.accion` que necesita la persona; null si no hace falta ninguno.
  // De momento solo se declara: lo comprueba S5-A, cuando haya sesión y roles.
  permission: string | null;
}
