import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { usePlanEvents } from "./use-plan-events";
import { PLAN_ID, samplePlan } from "./plan-fixtures";

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  listeners = new Map<string, ((e: MessageEvent) => void)[]>();
  onerror: (() => void) | null = null;
  onopen: (() => void) | null = null;
  closed = false;
  readyState = 1;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener(type: string, fn: (e: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]);
  }
  removeEventListener() {}
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  emit(type: string) {
    for (const fn of this.listeners.get(type) ?? []) fn(new MessageEvent(type, { data: "{}" }));
  }
}

const plan = (status: Parameters<typeof samplePlan>[0] = {}) => samplePlan(status);
let current = plan({ status: "RUNNING" });
const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => Response.json(current));

beforeEach(() => {
  FakeEventSource.instances = [];
  current = plan({ status: "RUNNING" });
  fetchMock.mockClear();
  vi.stubGlobal("EventSource", FakeEventSource);
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("usePlanEvents", () => {
  it("carga el plan y se suscribe al stream del proxy mientras está en marcha", async () => {
    const { result } = renderHook(() => usePlanEvents(PLAN_ID));
    await waitFor(() => expect(result.current.plan?.status).toBe("RUNNING"));
    expect(fetchMock.mock.calls[0][0]).toBe(`/api/agent-plans/${PLAN_ID}`);
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(FakeEventSource.instances[0].url).toBe(`/api/agent-plans/${PLAN_ID}/events`);
  });

  it("live solo es true cuando la conexión se abre (onopen)", async () => {
    const { result } = renderHook(() => usePlanEvents(PLAN_ID));
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    expect(result.current.live).toBe(false);
    act(() => FakeEventSource.instances[0].onopen?.());
    expect(result.current.live).toBe(true);
  });

  it("no se suscribe si el plan está pendiente de aprobar", async () => {
    current = plan({ status: "PROPOSED" });
    const { result } = renderHook(() => usePlanEvents(PLAN_ID));
    await waitFor(() => expect(result.current.plan?.status).toBe("PROPOSED"));
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("un evento vuelve a pedir el plan con debounce (varios eventos, una petición)", async () => {
    const { result } = renderHook(() => usePlanEvents(PLAN_ID, { debounceMs: 20 }));
    await waitFor(() => expect(result.current.plan).not.toBeNull());
    fetchMock.mockClear();
    current = plan({ status: "RUNNING", claudeCalls: 3 });
    const es = FakeEventSource.instances[0];
    act(() => {
      es.emit("step.status");
      es.emit("step.status");
      es.emit("wave.coordinated");
    });
    await waitFor(() => expect(result.current.plan?.claudeCalls).toBe(3));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("cierra el stream al llegar a un estado terminal", async () => {
    const { result } = renderHook(() => usePlanEvents(PLAN_ID, { debounceMs: 5 }));
    await waitFor(() => expect(result.current.plan).not.toBeNull());
    const es = FakeEventSource.instances[0];
    current = plan({ status: "DONE" });
    act(() => es.emit("plan.status"));
    await waitFor(() => expect(result.current.plan?.status).toBe("DONE"));
    expect(es.closed).toBe(true);
    expect(result.current.live).toBe(false);
  });

  it("reconecta si el stream se cae sin llegar al estado terminal", async () => {
    const { result } = renderHook(() => usePlanEvents(PLAN_ID, { retryMs: 10, debounceMs: 5 }));
    await waitFor(() => expect(result.current.plan).not.toBeNull());
    const es = FakeEventSource.instances[0];
    es.readyState = 2;
    act(() => es.onerror?.());
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(2));
    expect(es.closed).toBe(true);
  });

  it("al desmontar cierra el stream y no pide nada más", async () => {
    const { result, unmount } = renderHook(() => usePlanEvents(PLAN_ID, { debounceMs: 20 }));
    await waitFor(() => expect(result.current.plan).not.toBeNull());
    const es = FakeEventSource.instances[0];
    act(() => es.emit("step.status"));
    fetchMock.mockClear();
    unmount();
    expect(es.closed).toBe(true);
    await new Promise((r) => setTimeout(r, 60));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("con planId null no hace nada", () => {
    renderHook(() => usePlanEvents(null));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("expone el error si el plan no se puede cargar", async () => {
    fetchMock.mockImplementationOnce(async () => Response.json({ message: "no existe" }, { status: 404 }));
    const { result } = renderHook(() => usePlanEvents(PLAN_ID));
    await waitFor(() => expect(result.current.error).toBe("No se pudo cargar el plan."));
  });
});
