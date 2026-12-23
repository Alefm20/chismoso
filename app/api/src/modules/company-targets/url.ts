// Normaliza una URL para comparar fuentes (sin fragmento, host en minúsculas,
// sin barra final). Devuelve null si no es una URL válida.
export function normalizeUrl(url: string): string | null {
  try {
    const u = new URL(url);
    u.hash = '';
    const s = `${u.protocol}//${u.host.toLowerCase()}${u.pathname}${u.search}`;
    return s.replace(/\/+$/, '');
  } catch {
    return null;
  }
}
