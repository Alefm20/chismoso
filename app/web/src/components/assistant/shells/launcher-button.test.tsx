import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { LauncherButton } from "./launcher-button";
import { BackgroundIndicator } from "./background-indicator";
import { PlanActivityProvider } from "../state/plan-activity-provider";

vi.mock("../state/assistant-provider", () => ({
  useAssistant: () => ({ open: false, running: false, toggle: () => {} }),
}));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href}>{children}</a> }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubActivity(steps: { status: "RUNNING" | "QUEUED" }[]) {
  vi.stubGlobal("EventSource", undefined);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        steps: steps.map((s, i) => ({ planId: "p", planTitle: "P", order: i + 1, wave: 1, subagentType: "investigador-web", title: `t${i}`, status: s.status, startedAt: null })),
        plans: steps.length ? [{ id: "p", title: "P", status: "RUNNING", startedAt: null, approvedAt: null }] : [],
      }),
    ),
  );
}

describe("LauncherButton con actividad", () => {
  it("muestra «2 trabajando» y lo anuncia de forma accesible", async () => {
    stubActivity([{ status: "RUNNING" }, { status: "RUNNING" }, { status: "QUEUED" }]);
    render(<PlanActivityProvider><LauncherButton /></PlanActivityProvider>);
    expect(await screen.findByText("2 trabajando")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("2 subagentes trabajando");
  });

  it("sin subagentes en marcha no muestra contador", async () => {
    stubActivity([]);
    render(<PlanActivityProvider><LauncherButton /></PlanActivityProvider>);
    await Promise.resolve();
    expect(screen.queryByTestId("launcher-working")).toBeNull();
    expect(screen.getByRole("status").textContent).toBe("");
  });
});

describe("BackgroundIndicator conectado", () => {
  it("aparece con actividad, también en /assistant, y se oculta sin ella", async () => {
    stubActivity([{ status: "RUNNING" }]);
    const { unmount } = render(<PlanActivityProvider><BackgroundIndicator onPage hidden={false} /></PlanActivityProvider>);
    expect(await screen.findByTestId("background-indicator")).toBeTruthy();
    unmount();
    stubActivity([]);
    render(<PlanActivityProvider><BackgroundIndicator onPage={false} hidden={false} /></PlanActivityProvider>);
    await Promise.resolve();
    expect(screen.queryByTestId("background-indicator")).toBeNull();
  });
});
