// Nombre del plugin principal (app/claude): va en la configuración MCP y en el
// prefijo de sus tools (`mcp__chismoso__system_health`). Cambia en los dos lados a la vez.
export const MCP_SERVER_NAME = 'chismoso';

// El plugin se llamaba «findwork»: los registros guardados entonces conservan ese prefijo.
const PREFIX = /^mcp__(?:chismoso|findwork)__/;

/** Id de una tool tal como está en el catálogo, sin el prefijo del plugin. */
export const bareToolName = (name: string) => name.replace(PREFIX, '');
