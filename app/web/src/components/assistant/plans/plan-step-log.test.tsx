import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { PlanStepLog, toolName, type AgentPlanStepWithLog } from "./plan-step-log";

const step = (over: Partial<AgentPlanStepWithLog> = {}): AgentPlanStepWithLog => ({
  order: 1,
  wave: 1,
  subagentType: "researcher",
  title: "Buscar",
  status: "RUNNING",
  report: null,
  claudeCalls: 1,
  tokensUsed: 0,
  startedAt: "2026-12-15T10:00:00.000Z",
  finishedAt: null,
  error: null,
  ...over,
});

describe("PlanStepLog", () => {
  it("no pinta nada si la API no trae registro (lista de planes)", () => {
    const { container } = render(<PlanStepLog step={step()} />);
    expect(container.innerHTML).toBe("");
  });

  it("muestra estado vacío mientras arranca", () => {
    render(<PlanStepLog step={step({ actions: [] })} />);
    expect(screen.getByText(/todavía no ha usado ninguna herramienta/i)).toBeTruthy();
  });

  it("lista cada acción con su estado, entrada, resultado y duración", () => {
    render(
      <PlanStepLog
        step={step({
          actions: [
            { id: "a", tool: "mcp__chismoso__search_items", input: '{"q":"react"}', result: "3 resultados", ok: true, startedAt: "2026-12-15T10:00:01.000Z", finishedAt: "2026-12-15T10:00:03.000Z" },
            { id: "b", tool: "get_item", input: null, result: "no existe", ok: false, startedAt: "2026-12-15T10:00:04.000Z", finishedAt: "2026-12-15T10:00:05.000Z" },
            { id: "c", tool: "WebFetch", input: null, result: null, ok: null, startedAt: "2026-12-15T10:00:06.000Z", finishedAt: null },
          ],
        })}
      />,
    );
    expect(screen.getByRole("heading", { name: /registro · 3 acciones/i })).toBeTruthy();
    const items = within(screen.getByRole("list", { name: /acciones del subagente/i })).getAllByRole("listitem");
    expect(items).toHaveLength(3);
    expect(within(items[0]).getByText("search items")).toBeTruthy();
    expect(within(items[0]).getByLabelText("Hecha")).toBeTruthy();
    expect(within(items[0]).getByText("2 s")).toBeTruthy();
    expect(within(items[0]).getByText(/3 resultados/)).toBeTruthy();
    expect(within(items[1]).getByLabelText("Falló")).toBeTruthy();
    expect(within(items[2]).getByLabelText("En marcha")).toBeTruthy();
  });

  it("quita el prefijo MCP del nombre", () => {
    expect(toolName("mcp__chismoso__list_items")).toBe("list items");
    // Registros guardados antes de cambiar el nombre del plugin.
    expect(toolName("mcp__findwork__list_items")).toBe("list items");
  });
});
