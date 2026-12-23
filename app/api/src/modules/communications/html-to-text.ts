// Texto plano de un cuerpo HTML cuando el correo no trae text/plain (REQ-095 AC7).
// Sin dependencias; el HTML es DATO (RULE-009): no se ejecuta ni se sigue nada.

// Marcadores del comienzo de la cita en Gmail, Outlook y Apple Mail: todo lo que sigue es cita.
const QUOTE_MARKERS = [
  /<[a-z][^>]*class\s*=\s*["'][^"']*\bgmail_quote\b/i,
  /<[a-z][^>]*(?:id|class)\s*=\s*["'][^"']*\b(?:divRplyFwdMsg|OutlookMessageHeader|appendonsend|yahoo_quoted)\b/i,
  /<[a-z][^>]*type\s*=\s*["']cite["']/i,
];

const NAMED: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ntilde: 'ñ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú' };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

export function htmlToText(html: string | null | undefined): string {
  if (!html) return '';
  let h = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(style|script|head)\b[\s\S]*?<\/\1\s*>/gi, '');
  // Cita: se corta en el primer marcador; los <blockquote> (anidados) se quitan de dentro afuera.
  for (const re of QUOTE_MARKERS) {
    const m = re.exec(h);
    if (m) h = h.slice(0, m.index);
  }
  const inner = /<blockquote\b[^>]*>(?:(?!<blockquote\b)[\s\S])*?<\/blockquote\s*>/gi;
  for (let prev = ''; prev !== h; ) {
    prev = h;
    h = h.replace(inner, '');
  }
  h = h
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h[1-6]|table|ul|ol|pre)\s*>|<hr\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '');
  return decodeEntities(h)
    .split('\n')
    .map((l) => l.replace(/[ \t ]+/g, ' ').trim())
    .filter((l, i, a) => l !== '' || (i > 0 && a[i - 1] !== ''))
    .join('\n')
    .trim();
}
