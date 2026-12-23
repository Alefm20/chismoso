import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { BackgroundIndicatorView } from "./background-indicator";
import type { AgentPlanActivity } from "@/lib/api/agent-plan-types";

vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

afterEach(cleanup);

const activity: AgentPlanActivity = {
  steps: [
    { planId: "p1", planTitle: "Plan uno", order: 1, wave: 1, subagentType: "buscador-empleo", title: "Buscar ofertas", status: "RUNNING", startedAt: new Date(Date.now() - 65_000).toISOString() },
    { planId: "p2", planTitle: "Plan dos", order: 2, wave: 1, subagentType: "investigador-web", title: "Investigar", status: "QUEUED", startedAt: null },
  ],
  plans: [
    { id: "p1", title: "Plan uno", status: "RUNNING", startedAt: null, approvedAt: null },
    { id: "p2", title: "Plan dos", status: "RUNNING", startedAt: null, approvedAt: null },
  ],
};

describe("BackgroundIndicatorView", () => {
  it("no se pinta sin actividad", () => {
    render(<BackgroundIndicatorView activity={{ steps: [], plans: [] }} onOpenPlan={() => {}} />);
    expect(screen.queryByTestId("background-indicator")).toBeNull();
  });

  it("lista los pasos con subagente, título, plan y tiempo; cada fila abre su plan; pie a /agent?tab=planes", () => {
    const onOpen = vi.fn();
    render(<BackgroundIndicatorView activity={activity} onOpenPlan={onOpen} />);
    fireEvent.click(screen.getByRole("button", { name: /En segundo plano/ }));
    expect(screen.getByText("Buscador de empleo")).toBeTruthy();
    expect(screen.getByText("Buscar ofertas")).toBeTruthy();
    expect(screen.getByText("Plan: Plan uno")).toBeTruthy();
    expect(screen.getByText(/1 min/)).toBeTruthy();
    expect(screen.getByText("En cola")).toBeTruthy();
    fireEvent.click(screen.getByText("Investigar"));
    expect(onOpen).toHaveBeenCalledWith("p2");
    expect(screen.getByRole("link", { name: /planes/i }).getAttribute("href")).toBe("/agent?tab=planes");
  });
});
