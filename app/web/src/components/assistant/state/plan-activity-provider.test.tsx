import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { PlanActivityProvider, usePlanActivity } from "./plan-activity-provider";
import { PLAN_ID, samplePlan } from "../plans/plan-fixtures";
import type { AgentPlanActivity } from "@/lib/api/agent-plan-types";

vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock("../plans/plan-graph-dialog", () => ({
  PlanGraphDialog: ({ planId, open }: { planId: string; open: boolean }) => (open ? <div>grafo {planId}</div> : null),
}));

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  listeners = new Map<string, ((e: MessageEvent) => void)[]>();
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 0;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: (e: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  close() {
    this.readyState = 2;
  }
  emit(type: string, data: unknown = {}) {
    for (const fn of this.listeners.get(type) ?? []) fn(new MessageEvent(type, { data: JSON.stringify(data) }));
  }
}

const running: AgentPlanActivity = {
  steps: [{ planId: PLAN_ID, planTitle: "Plan", order: 1, wave: 1, subagentType: "investigador-web", title: "Paso", status: "RUNNING", startedAt: "2026-12-15T10:00:00Z" }],
  plans: [{ id: PLAN_ID, title: "Plan", status: "RUNNING", startedAt: "2026-12-15T10:00:00Z", approvedAt: null }],
};
let activity: AgentPlanActivity = running;
let planStatus: "RUNNING" | "DONE" | "FAILED" = "RUNNING";
const fetchMock = vi.fn<(url: string) => Promise<Response>>(async (url) => {
  if (url.endsWith("/activity")) return Response.json(activity);
  return Response.json(samplePlan({ status: planStatus, title: "Mi plan" }));
});
const activityCalls = () => fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/activity")).length;

function Consumer({ id }: { id: string }) {
  const { running: n } = usePlanActivity();
  return <p>{id}:{n}</p>;
}

function setHidden(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  FakeEventSource.instances = [];
  activity = running;
  planStatus = "RUNNING";
  fetchMock.mockClear();
  vi.mocked(toast).mockClear();
  vi.mocked(toast.error).mockClear();
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("fetch", fetchMock);
  setHidden(false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("PlanActivityProvider", () => {
  it("abre una sola conexión SSE aunque haya varios consumidores", async () => {
    render(
      <PlanActivityProvider>
        <Consumer id="a" />
        <Consumer id="b" />
        <Consumer id="c" />
      </PlanActivityProvider>,
    );
    await waitFor(() => expect(screen.getAllByText(/:1$/)).toHaveLength(3));
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toBe("/api/agent-plans/events");
  });

  it("un evento vuelve a pedir /activity con debounce (ráfaga, una petición)", async () => {
    render(<PlanActivityProvider debounceMs={20}><Consumer id="a" /></PlanActivityProvider>);
    await waitFor(() => screen.getByText("a:1"));
    const before = activityCalls();
    const es = FakeEventSource.instances[0];
    act(() => {
      es.emit("step.status");
      es.emit("step.status");
      es.emit("wave.coordinated");
    });
    await waitFor(() => expect(activityCalls()).toBe(before + 1));
  });

  it("si el SSE da error (503) sondea cada 30 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<PlanActivityProvider pollMs={30_000}><Consumer id="a" /></PlanActivityProvider>);
    await vi.advanceTimersByTimeAsync(0);
    const es = FakeEventSource.instances[0];
    act(() => {
      es.readyState = 2;
      es.onerror?.();
    });
    const before = activityCalls();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(activityCalls()).toBe(before + 1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(activityCalls()).toBe(before + 2);
  });

  it("sin sesión (401) avisa, y mientras está en pausa ni sondea ni abre canales; al volver, sí", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onAccess = vi.fn();
    const at = (paused: boolean) => <PlanActivityProvider pollMs={30_000} paused={paused} onAccess={onAccess}><Consumer id="a" /></PlanActivityProvider>;
    const { rerender } = render(at(false));
    await vi.advanceTimersByTimeAsync(0);
    fetchMock.mockImplementationOnce(async () => Response.json({}, { status: 401 }));
    act(() => FakeEventSource.instances[0].onerror?.());
    await vi.advanceTimersByTimeAsync(0);
    expect(onAccess).toHaveBeenCalledExactlyOnceWith(401);
    rerender(at(true));
    const calls = activityCalls();
    await vi.advanceTimersByTimeAsync(300_000);
    expect(activityCalls()).toBe(calls);
    expect(FakeEventSource.instances).toHaveLength(1);
    rerender(at(false));
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeEventSource.instances).toHaveLength(2);
  });

  it("con la pestaña oculta cierra el stream y no sondea; al volver reconecta y repide", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<PlanActivityProvider pollMs={30_000}><Consumer id="a" /></PlanActivityProvider>);
    await vi.advanceTimersByTimeAsync(0);
    const first = FakeEventSource.instances[0];
    act(() => {
      first.readyState = 2;
      first.onerror?.();
    });
    act(() => setHidden(true));
    expect(first.readyState).toBe(2);
    const hiddenCalls = activityCalls();
    await vi.advanceTimersByTimeAsync(90_000);
    expect(activityCalls()).toBe(hiddenCalls);
    expect(FakeEventSource.instances).toHaveLength(1);
    act(() => setHidden(false));
    await vi.advanceTimersByTimeAsync(0);
    expect(FakeEventSource.instances).toHaveLength(2);
    expect(activityCalls()).toBe(hiddenCalls + 1);
  });

  it("avisa con un toast «Ver» cuando un plan pasa a terminal y el botón abre el grafo", async () => {
    render(<PlanActivityProvider debounceMs={10}><Consumer id="a" /></PlanActivityProvider>);
    await waitFor(() => screen.getByText("a:1"));
    activity = { steps: [], plans: [] };
    planStatus = "DONE";
    act(() => FakeEventSource.instances[0].emit("plan.status", { planId: PLAN_ID, type: "plan.status", status: "DONE", at: "" }));
    await waitFor(() => expect(toast).toHaveBeenCalledTimes(1));
    const [message, options] = vi.mocked(toast).mock.calls[0] as unknown as [string, { action: { label: string; onClick: () => void } }];
    expect(message).toContain("Mi plan");
    expect(options.action.label).toBe("Ver");
    await waitFor(() => screen.getByText("a:0"));
    // La desaparición de /activity no duplica el aviso.
    expect(toast).toHaveBeenCalledTimes(1);
    act(() => options.action.onClick());
    expect(screen.getByText(`grafo ${PLAN_ID}`)).toBeTruthy();
  });

  it("un plan que falla avisa como error, y no hay aviso si sigue en marcha", async () => {
    render(<PlanActivityProvider debounceMs={10}><Consumer id="a" /></PlanActivityProvider>);
    await waitFor(() => screen.getByText("a:1"));
    activity = { steps: [], plans: [] };
    planStatus = "FAILED";
    act(() => FakeEventSource.instances[0].emit("step.status"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(toast).not.toHaveBeenCalled();
  });

  it("un plan que sale de /activity sin terminar no se vuelve a consultar en cada carga", async () => {
    render(<PlanActivityProvider debounceMs={10}><Consumer id="a" /></PlanActivityProvider>);
    await waitFor(() => screen.getByText("a:1"));
    activity = { steps: [], plans: [] };
    planStatus = "RUNNING";
    const planCalls = () => fetchMock.mock.calls.filter(([u]) => !String(u).endsWith("/activity")).length;
    act(() => FakeEventSource.instances[0].emit("step.status"));
    await waitFor(() => expect(planCalls()).toBe(1));
    act(() => FakeEventSource.instances[0].emit("step.status"));
    await waitFor(() => expect(activityCalls()).toBeGreaterThanOrEqual(3));
    expect(planCalls()).toBe(1);
  });
});
