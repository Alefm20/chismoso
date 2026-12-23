import { describe, expect, it } from "vitest";
import {
  formatUsage,
  modelLabel,
  resolveScope,
  type AssistantScopeInfo,
} from "./assistant-types";

const scope = (key: string, paths: string[]): AssistantScopeInfo => ({
  key,
  label: key,
  paths,
  suggestions: [],
  tools: [],
});
const scopes = [
  scope("all", ["/assistant"]),
  scope("summary", ["/"]),
  scope("agent", ["/agent", "/notifications"]),
  scope("settings", ["/settings"]),
];

describe("resolveScope", () => {
  it("coincide la ruta exacta y los subniveles", () => {
    expect(resolveScope("/settings", scopes)).toBe("settings");
    expect(resolveScope("/settings/roles", scopes)).toBe("settings");
    expect(resolveScope("/notifications", scopes)).toBe("agent");
  });

  it("`/` solo coincide exacta, no es prefijo de todo", () => {
    expect(resolveScope("/", scopes)).toBe("summary");
    expect(resolveScope("/design-system", scopes)).toBe("all");
  });

  it("no confunde prefijos parciales (/settingsx no es /settings)", () => {
    expect(resolveScope("/settingsx", scopes)).toBe("all");
  });

  it("sin ruta o sin datos cae en `all`", () => {
    expect(resolveScope(null, scopes)).toBe("all");
    expect(resolveScope("/settings", [])).toBe("all");
  });
});

describe("modelLabel y formatUsage", () => {
  const models = [
    { id: "claude-haiku-5-5", label: "Haiku 5.5", tier: "fast" as const, hint: "" },
  ];

  it("modelLabel usa la etiqueta, el id si no está en el catálogo y null si no hay", () => {
    expect(modelLabel("claude-haiku-5-5", models)).toBe("Haiku 5.5");
    expect(modelLabel("otro", models)).toBe("otro");
    expect(modelLabel(null, models)).toBeNull();
  });

  it("formatUsage suma la caché al contexto y formatea el coste", () => {
    const text = formatUsage({
      inputTokens: 2,
      outputTokens: 12,
      cacheReadTokens: 10000,
      cacheCreationTokens: 2000,
      costUsd: 0.00141,
      models: [],
    });
    expect(text).toBe("12.002 de contexto · 12 de salida · $0,0014");
  });

  it("sin coste no lo muestra", () => {
    const text = formatUsage({
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
      costUsd: null,
      models: [],
    });
    expect(text).not.toContain("$");
  });
});
