import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { PlanGraph } from "./plan-graph";
import { PlanStepDialog } from "./plan-step-dialog";
import { sampleSteps } from "./plan-fixtures";

afterEach(cleanup);

describe("PlanGraph", () => {
  it("los nodos en marcha muestran la acción en curso del subagente; los demás no", () => {
    const steps = sampleSteps(["DONE", "RUNNING", "RUNNING", "PENDING"]);
    steps[1].currentAction = "run_osm_search";
    steps[2].currentAction = null;
    render(<PlanGraph steps={steps} onSelect={vi.fn()} />);
    const actions = screen.getAllByTestId("step-action").map((e) => e.textContent);
    expect(actions).toEqual(["Buscando en el mapa…", "Empezando…"]);
  });

  it("agrupa los pasos por ola, en orden, con su subagente", () => {
    render(<PlanGraph steps={sampleSteps()} onSelect={vi.fn()} />);
    const waves = screen.getAllByRole("listitem", { name: /^Ola \d/ });
    expect(waves.map((w) => w.getAttribute("aria-label"))).toEqual(["Ola 1", "Ola 2", "Ola 3"]);
    const first = within(waves[0]);
    expect(first.getAllByRole("button")).toHaveLength(2);
    expect(first.getByText("Buscador de empleadores")).toBeTruthy();
    expect(first.getByText("Investigador web")).toBeTruthy();
    expect(within(waves[1]).getByText("Evaluador de empresa")).toBeTruthy();
    expect(within(waves[2]).getAllByRole("button")).toHaveLength(1);
  });

  it("dice el estado de cada paso con texto, no solo con color", () => {
    render(<PlanGraph steps={sampleSteps(["DONE", "RUNNING", "FAILED", "SKIPPED"])} onSelect={vi.fn()} />);
    const nodes = screen.getAllByRole("button");
    expect(within(nodes[0]).getByText("Hecho")).toBeTruthy();
    expect(within(nodes[1]).getByText("En marcha")).toBeTruthy();
    expect(within(nodes[2]).getByText("Falló")).toBeTruthy();
    expect(within(nodes[3]).getByText("Omitido")).toBeTruthy();
  });

  it("indica de qué pasos depende cada nodo y la animación respeta prefers-reduced-motion", () => {
    render(<PlanGraph steps={sampleSteps(["DONE", "RUNNING", "PENDING", "PENDING"])} onSelect={vi.fn()} />);
    expect(screen.getByText("Tras el paso 1, 2")).toBeTruthy();
    const running = screen.getAllByRole("button")[1];
    expect(running.className).toMatch(/motion-safe:animate-pulse/);
    expect(running.className).not.toMatch(/(^|\s)animate-/);
  });

  it("cada nodo es un botón enfocable y pulsarlo avisa del paso", () => {
    const onSelect = vi.fn();
    const steps = sampleSteps();
    render(<PlanGraph steps={steps} onSelect={onSelect} />);
    const node = screen.getAllByRole("button")[2];
    expect(node.tabIndex).toBe(0);
    node.focus();
    expect(document.activeElement).toBe(node);
    fireEvent.click(node);
    expect(onSelect).toHaveBeenCalledWith(steps[2]);
  });
});

describe("PlanStepDialog", () => {
  it("muestra estado, subagente, rol e instrucciones del paso", () => {
    const step = sampleSteps(["RUNNING"])[0];
    render(<PlanStepDialog step={step} open onOpenChange={vi.fn()} />);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Buscar empresas en Valencia")).toBeTruthy();
    expect(within(dialog).getByText("En marcha")).toBeTruthy();
    expect(within(dialog).getByText("Buscador de empleadores")).toBeTruthy();
    expect(within(dialog).getByText(/Busca empresas que podrían contratar/)).toBeTruthy();
    expect(within(dialog).getByText(/Busca empresas de software en Valencia/)).toBeTruthy();
  });

  it("muestra el informe: resumen, hallazgos, enlaces a pantallas, fuera de alcance, consumo y error", () => {
    const step = {
      ...sampleSteps(["DONE"])[0],
      status: "DONE_WITH_CONCERNS" as const,
      claudeCalls: 3,
      tokensUsed: 12_345,
      startedAt: "2026-12-15T10:00:00.000Z",
      finishedAt: "2026-12-15T10:03:05.000Z",
      error: "Una búsqueda falló",
      report: {
        status: "DONE_WITH_CONCERNS" as const,
        summary: "Encontré 5 empresas.",
        findings: ["Acme encaja", { name: "Globex", score: 70 }],
        refs: { Company: ["c-1", "c-2"], JobOpportunity: ["o-1"], SearchDefinition: ["s-1"], Otro: ["x"] },
        outOfScope: [{ tool: "create_company", params: "{\"name\":\"Acme\"}", reason: "Fuera de los límites del plan" }],
      },
    };
    render(<PlanStepDialog step={step} open onOpenChange={vi.fn()} />);
    const d = within(screen.getByRole("dialog"));
    expect(d.getByText("Hecho con reservas", { selector: "[data-slot=badge]" })).toBeTruthy();
    expect(d.getByText("Encontré 5 empresas.")).toBeTruthy();
    expect(d.getByText("Acme encaja")).toBeTruthy();
    expect(d.getByText(/Globex/)).toBeTruthy();
    expect(d.getByRole("link", { name: /Empresas/ }).getAttribute("href")).toBe("/companies");
    expect(d.getByRole("link", { name: /Ofertas/ }).getAttribute("href")).toBe("/opportunities");
    expect(d.getByRole("link", { name: /Búsquedas/ }).getAttribute("href")).toBe("/search");
    expect(d.getByText(/\{"name":"Acme"\}/)).toBeTruthy();
    expect(d.getByText(/propuesta pendiente/i)).toBeTruthy();
    expect(d.getByText(/create_company/)).toBeTruthy();
    expect(d.getByText("3 llamadas a Claude")).toBeTruthy();
    expect(d.getByText(/12\.345 tokens|12345 tokens/)).toBeTruthy();
    expect(d.getByText("3 min 5 s")).toBeTruthy();
    expect(d.getByRole("alert").textContent).toContain("Una búsqueda falló");
  });

  it("sin informe dice que aún no hay", () => {
    render(<PlanStepDialog step={sampleSteps()[0]} open onOpenChange={vi.fn()} />);
    expect(screen.getByText(/Todavía no hay informe/)).toBeTruthy();
  });

  it("se cierra con Escape", () => {
    const onOpenChange = vi.fn();
    render(<PlanStepDialog step={sampleSteps()[0]} open onOpenChange={onOpenChange} />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false, expect.anything());
  });
});
