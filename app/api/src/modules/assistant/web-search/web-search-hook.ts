// Hook PreToolUse de WebSearch. Lo ejecuta Claude Code en un proceso aparte, sin nada
// más de la API: pide permiso y termina. Código 0, la búsqueda sigue; 2, se niega y
// Claude lee lo escrito en stderr. Empieza negando: solo un «sí» explícito lo cambia.
const TIMEOUT_MS = 8_000;

const FAILED =
  'No se pudo comprobar cuántas búsquedas en Internet quedan hoy, así que esta no se ha hecho. No lo intentes de nuevo ni busques por otra vía. ' +
  'Díselo a la persona en una frase y sigue con lo demás que puedas hacer sin buscar.';

const denied = (limit: number) =>
  (limit === 0
    ? 'Las búsquedas en Internet están desactivadas para esta empresa (límite diario: 0). '
    : `Hoy ya se han usado las ${limit} búsquedas en Internet de la empresa; mañana habrá más. `) +
  'No busques más ni lo intentes por otra vía. Díselo a la persona en una frase, junto con que el límite se cambia en Configuración, y sigue con lo demás que puedas hacer sin buscar.';

process.exitCode = 2;

async function ask(): Promise<string | null> {
  const { CHISMOSO_API_URL: api, CHISMOSO_AGENT_TOKEN: token, PLUGIN_CLIENT_KEY: key } = process.env;
  if (!api || !token || !key) return FAILED;
  const res = await fetch(new URL('/assistant/web-searches', api), {
    method: 'POST',
    headers: { 'x-client-key': key, authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (res.status !== 200) return FAILED;
  const answer = (await res.json()) as { allowed?: unknown; limit?: unknown } | null;
  if (answer?.allowed === true) return null;
  return answer?.allowed === false && Number.isInteger(answer.limit) ? denied(answer.limit as number) : FAILED;
}

// Del error no se cuenta nada: podría llevar la dirección o las cabeceras.
const reason = await ask().catch(() => FAILED);
if (reason === null) process.exitCode = 0;
else process.stderr.write(reason);

export {};
