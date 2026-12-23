// REQ-095 AC7 · DEC-098. Detecta, sin IA y sin dependencias, si un correo entrante
// pide no ser contactado. El contenido del correo es DATO (RULE-009): aquí solo se
// compara con una lista cerrada de expresiones; nada del texto se ejecuta ni se
// interpreta como instrucción.
//
// Preferimos falsos positivos reversibles a seguir escribiendo a quien pidió que no:
// «no me escribas más tarde que…» cuenta como baja. La persona la quita en
// Configuración y queda auditada y notificada.

// Línea que introduce la cita del mensaje anterior: «El lun, 3 nov 2026, X escribió:»,
// «On Mon, … wrote:», «Le … a écrit :», «Am … schrieb X:» (con o sin dos puntos; los
// clientes la parten en hasta tres líneas).
const QUOTE_INTRO = /^(el|on|le|am)\s.*(escribi[oó]|wrote|a [eé]crit|schrieb).*$/i;
const ORIGINAL_MARKER = /^-{2,}\s*(original message|mensaje original|forwarded message|mensaje reenviado|message d'origine|urspr[uü]ngliche nachricht)\s*-{2,}$/i;
// Separador de Outlook (guiones bajos) o de reenvío (guiones).
const SEPARATOR = /^[_-]{4,}$/;
const HEADER_FROM = /^(de|from|von|da)\s*:/i;
const HEADER_MID = /^(enviado( el)?|sent|fecha|date|gesendet|envoy[eé])\s*:/i;
const HEADER_TO = /^(para|to|an|[àa])\s*:/i;

function startsQuote(lines: string[], i: number): boolean {
  const line = lines[i].trim();
  if (ORIGINAL_MARKER.test(line) || SEPARATOR.test(line)) return true;
  // Cabecera citada de Outlook: «De:» seguido de «Enviado:/Fecha:» y «Para:» en las líneas próximas.
  if (HEADER_FROM.test(line)) {
    const next = lines.slice(i + 1, i + 6).map((l) => l.trim());
    if (next.some((l) => HEADER_MID.test(l)) && next.some((l) => HEADER_TO.test(l))) return true;
  }
  if (/^(el|on|le|am)\s/i.test(line)) {
    for (let n = 1; n <= 3 && i + n <= lines.length; n++) {
      const joined = lines.slice(i, i + n).map((l) => l.trim()).join(' ');
      if (QUOTE_INTRO.test(joined)) return true;
    }
  }
  return false;
}

// Texto propio del remitente: sin líneas citadas («>») y sin lo que sigue a la cita.
export function ownText(body: string): string {
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const own: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (startsQuote(lines, i)) break;
    if (lines[i].trim().startsWith('>')) continue;
    own.push(lines[i]);
  }
  return own.join('\n');
}

const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Quita nuestra propia línea de baja (la actual y las anteriores) aunque venga sin
// marcas de cita y con otros saltos de línea: «BAJA» ahí es nuestro, no del contacto.
export function stripOwnLines(text: string, lines: string[]): string {
  let out = text;
  for (const line of lines) {
    const words = line.trim().split(/\s+/).filter(Boolean).map(escapeRe);
    if (words.length === 0) continue;
    // Tolera prefijos de cita («>») que un cliente deje al partir la línea.
    out = out.replace(new RegExp(words.join('[\\s>]+'), 'gi'), ' ');
  }
  return out;
}

// Sin tildes, minúsculas y espacios colapsados.
function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

// Lista cerrada (sobre texto plegado: sin tildes, minúsculas).
const PHRASES: RegExp[] = [
  // Español
  /\b(darme|dar|doy|dame|deme|dese|darse|dadme|denme)\s+de\s+baja\b/,
  /\b(solicito|quiero|pido|exijo)\s+(mi|la)\s+baja\b/,
  /\bno\s+(me\s+)?(escriba|escribas|escribais|escriban|escribir)\b/,
  /\bno\s+(vuelva|vuelvas|volvais|vuelvan)\s+a\s+(escribir|contactar|enviar)/,
  /\bno\s+me\s+(contacte|contactes|contacteis|contacten|llame|llames|llameis|llamen)\b/,
  /\bno\s+me\s+(envie|envies|envieis|envien|mande|mandes|mandeis|manden)\b/,
  /\bno\s+(deseo|quiero|queremos|deseamos|necesito)\s+(seguir\s+)?(recibir|que\s+me\s+(escriba|escriban|contacte|contacten))/,
  /\b(deje|dejen|dejad|dejes|dejeis)\s+de\s+(escribir|enviar|mandar|contactar|molestar)/,
  /\b(eliminar|eliminarme|eliminen|elimine|borrar|borrarme|borren|borre|quitar|quitarme|quiten|quite|excluir|excluirme|excluyan|excluya)\s+(me\s+|mi\s+(correo|email|e-mail|direccion|cuenta)\s+)?de\s+(su|sus|vuestra|vuestras|la|las|esta|esa)\s+(lista|listas|base de datos|bases de datos|envios|mailing)/,
  /\b(cancelar|cancelen|cancele)\s+(mi\s+)?suscripcion\b/,
  // Inglés
  /\bunsubscribe\b/,
  /\bremove\s+me\b/,
  /\btake\s+me\s+off\b/,
  /\bstop\s+(emailing|e-mailing|contacting|writing|sending)\b/,
  /\b(do\s+not|don'?t|dont)\s+(contact|email|e-mail|write\s+to|message)\b/,
  /\bopt[\s-]?out\b/,
  /\bno\s+longer\s+(wish|want)\s+to\s+(receive|hear)\b/,
  /\b(please\s+)?(delete|remove)\s+my\s+(email|e-mail|address|data|details)\b/,
];

// «BAJA» en mayúsculas (la palabra que pide nuestra línea de baja) o el mensaje
// entero reducido a «baja». En minúscula suelta («una tarifa baja») no cuenta.
const BAJA_UPPER = /(^|[^\p{L}])BAJA([^\p{L}]|$)/u;

// `unsubscribeLines`: la línea de baja configurada y las usadas antes; se eliminan del texto
// antes de buscar (nuestra línea contiene «BAJA»).
export function detectUnsubscribe(body: string, opts: { unsubscribeLines?: string[] } = {}): { matched: boolean; phrase?: string } {
  const text = stripOwnLines(ownText(body), opts.unsubscribeLines ?? []);
  if (BAJA_UPPER.test(text)) return { matched: true, phrase: 'BAJA' };
  const folded = fold(text);
  if (/^baja[\s.!]*$/.test(folded)) return { matched: true, phrase: 'baja' };
  for (const re of PHRASES) {
    const m = re.exec(folded);
    if (m) return { matched: true, phrase: m[0] };
  }
  return { matched: false };
}
