import { describe, expect, it } from "vitest";
import type { AssistantSessionSummary } from "@/lib/api/assistant-types";
import { filterSessions, groupSessionsByDate } from "./session-groups";

const s = (id: string, updatedAt: string, title = id): AssistantSessionSummary => ({
  id,
  title,
  status: "IDLE",
  createdAt: "",
  updatedAt,
});

describe("historial del chat", () => {
  const now = new Date(2026, 11, 14, 12, 0);

  it("agrupa por Hoy, Ayer, 7 días, 30 días y Anteriores, lo más reciente primero y sin grupos vacíos", () => {
    const groups = groupSessionsByDate(
      [
        s("vieja", new Date(2026, 5, 1).toISOString()),
        s("hoy-pronto", new Date(2026, 11, 14, 8).toISOString()),
        s("hoy-tarde", new Date(2026, 11, 14, 11).toISOString()),
        s("ayer", new Date(2026, 11, 13, 23).toISOString()),
        s("semana", new Date(2026, 11, 10).toISOString()),
        s("mes", new Date(2026, 10, 20).toISOString()),
        s("rota", "no-es-fecha"),
      ],
      now,
    );
    expect(groups.map((g) => [g.label, g.sessions.map((x) => x.id)])).toEqual([
      ["Hoy", ["hoy-tarde", "hoy-pronto"]],
      ["Ayer", ["ayer"]],
      ["Últimos 7 días", ["semana"]],
      ["Últimos 30 días", ["mes"]],
      ["Anteriores", ["vieja", "rota"]],
    ]);
    expect(groupSessionsByDate([s("a", new Date(2026, 11, 14, 9).toISOString())], now).map((g) => g.label)).toEqual(["Hoy"]);
  });

  it("busca por título sin distinguir mayúsculas ni acentos", () => {
    const list = [s("1", "", "Clínicas en Valencia"), s("2", "", "Informe para React")];
    expect(filterSessions(list, "clinicas").map((x) => x.id)).toEqual(["1"]);
    expect(filterSessions(list, "  ")).toHaveLength(2);
    expect(filterSessions(list, "zzz")).toHaveLength(0);
  });
});
