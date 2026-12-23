import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { PermissionsProvider } from "@/components/ds/permissions/permissions";
import { PlanCard } from "./plan-card";
import { BlockRenderer } from "./block-renderer";
import { PlanGraphDialog } from "../plans/plan-graph-dialog";
import { PLAN_ID, samplePlan, sampleSteps } from "../plans/plan-fixtures";
import type { AgentPlan } from "@/lib/api/agent-plan-types";
import type { PlanBlockData } from "@/lib/api/assistant-types";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

class FakeEventSource {
  static instances: FakeEventSource[] = [];
  readyState = 1;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    FakeEventSource.instances.push(this);
  }
  addEventListener() {}
  close() {
    this.readyState = 2;
  }
}

const block: PlanBlockData = { planId: PLAN_ID, hash: "a".repeat(64), title: "Comparar precios en Valencia", status: "PROPOSED" };

// El «servidor» de la prueba: GET devuelve `server`; las acciones se registran y responden `reply`.
let server: AgentPlan;
let reply: (action: string) => Response;
const calls: { url: string; body: unknown }[] = [];
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (!init?.method || init.method === "GET") return Response.json(server);
  calls.push({ url, body: JSON.parse(String(init.body)) });
  return reply(url.split("/").pop() ?? "");
});

beforeEach(() => {
  FakeEventSource.instances = [];
  calls.length = 0;
  server = samplePlan();
  reply = () => Response.json({ ok: true });
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("EventSource", FakeEventSource);
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const APPROVER = ["ia.usar", "ia.aprobar"];
function renderCard(b: Partial<PlanBlockData> = {}, onChange = vi.fn(), permissions = APPROVER) {
  render(
    <PermissionsProvider permissions={permissions}>
      <ul>
        <PlanCard block={{ ...block, ...b }} onChange={onChange} />
      </ul>
    </PermissionsProvider>,
  );
  return onChange;
}

describe("PlanCard · pendiente de aprobar", () => {
  it("enseña título, skill, preguntas, pasos por ola con su subagente, lo que contempla y el presupuesto", async () => {
    renderCard();
    await screen.findByText("Valencia y alrededores");
    expect(screen.getByText("Comparar precios en Valencia")).toBeTruthy();
    expect(screen.getByText("Comparar precios", { selector: "[data-testid=plan-skill]" })).toBeTruthy();
    expect(screen.getByText("¿Qué zona?")).toBeTruthy();
    const waves = screen.getAllByRole("listitem", { name: /^Ola \d/ });
    expect(waves).toHaveLength(3);
    expect(within(waves[0]).getByText(/Buscador precios/)).toBeTruthy();
    expect(screen.getByText("Este plan contempla")).toBeTruthy();
    expect(screen.getByText("No contempla cambiar precios")).toBeTruthy();
    expect(screen.getByText(/12 llamadas a Claude/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /Aprobar/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Rechazar/ })).toBeTruthy();
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("aprobar envía el hash y pasa a mostrar el grafo en vivo", async () => {
    renderCard();
    const approve = await screen.findByRole("button", { name: /Aprobar/ });
    await waitFor(() => expect((approve as HTMLButtonElement).disabled).toBe(false));
    server = samplePlan({ status: "RUNNING" }, sampleSteps(["RUNNING", "QUEUED", "PENDING", "PENDING"]));
    fireEvent.click(approve);
    await waitFor(() => expect(screen.queryByRole("button", { name: /Aprobar/ })).toBeNull());
    expect(calls).toEqual([{ url: `/api/agent-plans/${PLAN_ID}/approve`, body: { hash: "a".repeat(64) } }]);
    expect(await screen.findByRole("list", { name: /Pasos del plan/ })).toBeTruthy();
    expect(screen.getAllByText("En marcha").length).toBeGreaterThan(0);
    expect(FakeEventSource.instances).toHaveLength(1);
  });

  it("rechazar llama a reject y muestra «Rechazado»", async () => {
    const onChange = renderCard();
    const reject = await screen.findByRole("button", { name: /Rechazar/ });
    server = samplePlan({ status: "REJECTED" });
    fireEvent.click(reject);
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Rechazado/));
    expect(calls[0].url).toBe(`/api/agent-plans/${PLAN_ID}/reject`);
    expect(onChange).toHaveBeenCalledWith({ status: "REJECTED" });
  });

  it("409: explica que ya no está pendiente y refresca el estado real", async () => {
    renderCard();
    const approve = await screen.findByRole("button", { name: /Aprobar/ });
    reply = () => Response.json({ message: "x" }, { status: 409 });
    server = samplePlan({ status: "CANCELLED" });
    fireEvent.click(approve);
    expect((await screen.findByRole("alert")).textContent).toMatch(/ya no está pendiente/);
    await waitFor(() => expect(screen.getByRole("status").textContent).toMatch(/Cancelado/));
  });

  it("410: dice que caducó y que se lo pida de nuevo al asistente", async () => {
    renderCard();
    const approve = await screen.findByRole("button", { name: /Aprobar/ });
    reply = () => Response.json({ message: "x" }, { status: 410 });
    fireEvent.click(approve);
    expect((await screen.findByRole("alert")).textContent).toMatch(/caducó.*de nuevo/);
  });
});

describe("quién aprueba un plan", () => {
  it("sin ia.aprobar no se ofrece aprobar: espera a quien aprueba, y se puede retirar", async () => {
    renderCard({}, undefined, ["ia.usar"]);
    await screen.findByText("Valencia y alrededores");
    expect(screen.queryByRole("button", { name: /Aprobar/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Retirar/ })).toBeTruthy();
    expect(screen.getByText(/lo tiene que aprobar otra persona/)).toBeTruthy();
  });

  it("quien aprueba lo hace desde el plan abierto en Planes, con su hash y una sola vez", async () => {
    render(
      <PermissionsProvider permissions={APPROVER}>
        <PlanGraphDialog planId={PLAN_ID} open onOpenChange={vi.fn()} />
      </PermissionsProvider>,
    );
    const approve = await screen.findByRole("button", { name: /Aprobar/ });
    expect(screen.getByRole("button", { name: /Rechazar/ })).toBeTruthy();
    act(() => {
      approve.click();
      approve.click();
    });
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toEqual({ url: `/api/agent-plans/${PLAN_ID}/approve`, body: { hash: "a".repeat(64) } });
  });
});

describe("PlanCard · otros estados", () => {
  it("al reabrir una conversación antigua se refresca con el estado real del GET", async () => {
    server = samplePlan({ status: "DONE", summary: "Comparé 5 tiendas." }, sampleSteps(["DONE", "DONE", "DONE", "DONE"]));
    renderCard({ status: "PROPOSED" });
    await waitFor(() => expect(screen.getByText("Terminado")).toBeTruthy());
    expect(screen.getByText("Comparé 5 tiendas.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Aprobar/ })).toBeNull();
    expect(FakeEventSource.instances).toHaveLength(0);
  });

  it("RUNNING: grafo con estados en texto y botón para cancelar", async () => {
    server = samplePlan({ status: "RUNNING" }, sampleSteps(["DONE", "RUNNING", "QUEUED", "PENDING"]));
    renderCard({ status: "RUNNING" });
    const list = await screen.findByRole("list", { name: /Pasos del plan/ });
    expect(within(list).getByText("Hecho")).toBeTruthy();
    expect(within(list).getByText("En cola")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Cancelar plan/ })).toBeTruthy();
  });

  it("NEEDS_ATTENTION: lo dice en texto y enseña el grafo", async () => {
    server = samplePlan({ status: "NEEDS_ATTENTION" }, sampleSteps(["DONE", "NEEDS_CONTEXT", "SKIPPED", "SKIPPED"]));
    renderCard({ status: "NEEDS_ATTENTION" });
    await waitFor(() => expect(screen.getByText("Necesita tu atención")).toBeTruthy());
    expect(screen.getByText("Necesita contexto")).toBeTruthy();
  });

  it("pulsar un nodo abre el diálogo del paso (y se cierra con Escape)", async () => {
    server = samplePlan({ status: "RUNNING" }, sampleSteps(["RUNNING", "QUEUED", "PENDING", "PENDING"]));
    renderCard({ status: "RUNNING" });
    const list = await screen.findByRole("list", { name: /Pasos del plan/ });
    const node = within(list).getAllByRole("button")[0];
    node.focus();
    fireEvent.click(node);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/Busca tiendas en Valencia/)).toBeTruthy();
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("«Ver en grande» reutiliza el plan de la tarjeta sin abrir otro stream", async () => {
    server = samplePlan({ status: "RUNNING" }, sampleSteps(["RUNNING", "QUEUED", "PENDING", "PENDING"]));
    renderCard({ status: "RUNNING" });
    await screen.findByRole("list", { name: /Pasos del plan/ });
    await waitFor(() => expect(FakeEventSource.instances).toHaveLength(1));
    const gets = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: /Ver en grande/ }));
    await screen.findByRole("dialog");
    expect(FakeEventSource.instances).toHaveLength(1);
    expect(fetchMock.mock.calls.length).toBe(gets);
  });

  it("si el plan no se puede cargar sigue enseñando el título del bloque y avisa", async () => {
    fetchMock.mockImplementationOnce(async () => Response.json({}, { status: 404 }));
    renderCard();
    expect(screen.getByText("Comparar precios en Valencia")).toBeTruthy();
    expect((await screen.findByRole("alert")).textContent).toMatch(/No se pudo cargar el plan/);
  });
});

describe("BlockRenderer · plan", () => {
  it("pinta el bloque `plan` y descarta uno con datos inválidos", async () => {
    render(
      <ul>
        <BlockRenderer block={{ kind: "plan", data: { ...block } }} />
      </ul>,
    );
    expect(await screen.findByText("Comparar precios en Valencia")).toBeTruthy();
    cleanup();
    for (const hash of ["corto", "z".repeat(64)]) {
      const r = render(<BlockRenderer block={{ kind: "plan", data: { ...block, hash } }} />);
      expect(r.container.textContent).toBe("");
      r.unmount();
    }
    const { container } = render(<BlockRenderer block={{ kind: "plan", data: { planId: "../x", hash: "", title: "", status: "HACK" } }} />);
    expect(container.textContent).toBe("");
  });
});

describe("PlanGraphDialog", () => {
  it("muestra el plan entero con su grafo y no pide nada si está cerrado", async () => {
    server = samplePlan({ status: "RUNNING" }, sampleSteps(["DONE", "RUNNING", "PENDING", "PENDING"]));
    const { rerender } = render(<PlanGraphDialog planId={PLAN_ID} open={false} onOpenChange={vi.fn()} />);
    expect(fetchMock).not.toHaveBeenCalled();
    rerender(<PlanGraphDialog planId={PLAN_ID} open onOpenChange={vi.fn()} />);
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByRole("list", { name: /Pasos del plan/ });
    expect(within(dialog).getByText("Comparar precios en Valencia")).toBeTruthy();
    expect(FakeEventSource.instances).toHaveLength(1);
    await act(async () => {});
  });
});
