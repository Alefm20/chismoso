// Hooks de Claude Code que un chat puede activar (frontmatter `hooks:` de
// chat/<pantalla>/system-prompt.md; `"*"` = todos). Un hook ejecuta un comando
// en la máquina: solo scripts propios de la API, nunca configurables desde fuera.
// Aún no hay ninguno activo (llegará `require-acceptance`).

export interface HookDef {
  id: string;
  /** Una línea: qué impide o comprueba. */
  summary: string;
}

export const HOOKS: readonly HookDef[] = [];

export const HOOK_IDS: readonly string[] = HOOKS.map((h) => h.id);
