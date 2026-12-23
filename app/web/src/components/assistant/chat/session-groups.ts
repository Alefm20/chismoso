import type { AssistantSessionSummary } from "@/lib/api/assistant-types";

export interface SessionGroup {
  label: string;
  sessions: AssistantSessionSummary[];
}

const DAY = 86_400_000;

/** Agrupa por fecha de última actividad, como el historial de los chats de referencia. */
export function groupSessionsByDate(sessions: AssistantSessionSummary[], now = new Date()): SessionGroup[] {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const buckets: SessionGroup[] = [
    { label: "Hoy", sessions: [] },
    { label: "Ayer", sessions: [] },
    { label: "Últimos 7 días", sessions: [] },
    { label: "Últimos 30 días", sessions: [] },
    { label: "Anteriores", sessions: [] },
  ];
  const sorted = [...sessions].sort((x, y) => Date.parse(y.updatedAt) - Date.parse(x.updatedAt));
  for (const s of sorted) {
    const t = Date.parse(s.updatedAt);
    const i = Number.isNaN(t) ? 4 : t >= today ? 0 : t >= today - DAY ? 1 : t >= today - 7 * DAY ? 2 : t >= today - 30 * DAY ? 3 : 4;
    buckets[i].sessions.push(s);
  }
  return buckets.filter((b) => b.sessions.length > 0);
}

/** Filtro por título, sin distinguir mayúsculas ni acentos. */
export function filterSessions(sessions: AssistantSessionSummary[], query: string): AssistantSessionSummary[] {
  const norm = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  const q = norm(query.trim());
  return q ? sessions.filter((s) => norm(s.title).includes(q)) : sessions;
}
