import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { AgentPlanActivity } from "@/lib/api/agent-plan-types";
import { actionLabel } from "../plans/labels";
import { SubagentsChipView } from "./subagents-chip";

afterEach(cleanup);

const step = (planId: string, order: number, currentAction: string | null = null) => ({
  planId, planTitle: `Plan ${planId}`, order, wave: 1, subagentType: "redactor-informe", title: `Paso ${order}`,
  status: "RUNNING" as const, startedAt: new Date().toISOString(), currentAction,
});
const plan = (id: string, status: "APPROVED" | "RUNNING" = "RUNNING") => ({ id, title: `Plan ${id}`, status, startedAt: null, approvedAt: null });

describe("SubagentsChipView", () => {
  it("no se pinta sin planes activos", () => {
    render(<SubagentsChipView activity={{ steps: [], plans: [] }} onOpenPlan={() => {}} />);
    expect(screen.queryByTestId("subagents-chip")).toBeNull();
  });

  it("con 2 subagentes de un plan: «2 subagentes» y el clic abre ese plan directamente", () => {
    const onOpen = vi.fn();
    const activity: AgentPlanActivity = { steps: [step("p1", 1), step("p1", 2)], plans: [plan("p1")] };
    render(<SubagentsChipView activity={activity} onOpenPlan={onOpen} />);
    const chip = screen.getByRole("button", { name: "2 subagentes trabajando. Ver el plan" });
    expect(chip.textContent).toContain("2 subagentes");
    fireEvent.click(chip);
    expect(onOpen).toHaveBeenCalledWith("p1");
  });

  it("plan aprobado sin pasos en marcha: «Preparando plan»", () => {
    render(<SubagentsChipView activity={{ steps: [], plans: [plan("p1", "APPROVED")] }} onOpenPlan={() => {}} />);
    expect(screen.getByTestId("subagents-chip").textContent).toContain("Preparando plan");
  });

  it("varios planes: lista con la acción en curso; cada fila abre su plan", () => {
    const onOpen = vi.fn();
    const activity: AgentPlanActivity = { steps: [step("p1", 1, "WebSearch")], plans: [plan("p1"), plan("p2", "APPROVED")] };
    render(<SubagentsChipView activity={activity} onOpenPlan={onOpen} />);
    fireEvent.click(screen.getByTestId("subagents-chip"));
    expect(screen.getByText(/Buscando en la web…/)).toBeTruthy();
    expect(screen.getByText("Preparando…")).toBeTruthy();
    fireEvent.click(screen.getByText("Plan p2"));
    expect(onOpen).toHaveBeenCalledWith("p2");
  });
});

describe("chipText con pasos en cola", () => {
  it("un plan con todos sus pasos en cola dice «en cola», nunca «Preparando 0 planes»", () => {
    const queuedStep = { ...step("p1", 1), status: "QUEUED" as const, startedAt: null };
    render(<SubagentsChipView activity={{ steps: [queuedStep], plans: [plan("p1")] }} onOpenPlan={() => {}} />);
    expect(screen.getByTestId("subagents-chip").textContent).toContain("1 subagente en cola");
  });
});

describe("actionLabel", () => {
  it("traduce tools conocidas, acepta el prefijo MCP y cae en un texto genérico", () => {
    expect(actionLabel("knowledge_context")).toBe("Consultando la memoria…");
    expect(actionLabel("mcp__chismoso__knowledge_neighbors")).toBe("Consultando la memoria…");
    expect(actionLabel("mcp__findwork__knowledge_neighbors")).toBe("Consultando la memoria…");
    expect(actionLabel("tool_rara")).toBe("Trabajando…");
    expect(actionLabel(null)).toBeNull();
  });
});
