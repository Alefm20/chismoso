// Control previo de WebSearch: Claude Code ejecuta web-search-hook.ts antes de cada
// búsqueda y solo sigue si la API la ha contado (web-search.controller.ts).
import { fileURLToPath } from 'node:url';

// Compilado en dist; los tests lo ejecutan sin compilar.
export const WEB_SEARCH_HOOK = fileURLToPath(new URL(import.meta.url.endsWith('.ts') ? './web-search-hook.ts' : './web-search-hook.js', import.meta.url));

// Sin `onFailure: 'block'`, un hook que falla o que tarda demasiado deja pasar la
// búsqueda. Exige Claude Code 2.1.295 o posterior; antes de vencer estos segundos, el
// script ya se ha rendido por su cuenta. No lleva secretos: los lee de su entorno.
export const WEB_SEARCH_GATE = {
  PreToolUse: [
    {
      matcher: 'WebSearch',
      hooks: [{ type: 'command', command: process.execPath, args: [WEB_SEARCH_HOOK], timeout: 30, onFailure: 'block' }],
    },
  ],
};
