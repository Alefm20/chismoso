import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { BlockRenderer } from "./block-renderer";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/server-actions/assistant", () => ({ confirmProposal: vi.fn(), rejectProposal: vi.fn() }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const data = {
  id: "11111111-1111-4111-8111-111111111111",
  tool: "resume_version",
  summary: "Guardar una versión nueva del CV (1 página)",
  risk: "write",
  status: "PENDING",
};

const review = {
  template: "mi-diseno",
  pages: 1,
  plan: {
    template: "mi-diseno",
    approach: "Backend primero",
    reason: "La oferta pide APIs",
    prioritized: ["Experiencia con APIs"],
    keywords: ["NestJS"],
    unsupported: ["Kubernetes"],
  },
  differences: {
    removed: [{ section: "Idiomas", text: "Sección completa" }],
    moved: [{ section: "Secciones", text: "Experiencia" }],
    rewritten: [{ section: "Perfil", before: "Texto de antes", after: "Texto de después" }],
  },
  warnings: ["Stripe"],
  coverage: { missing: ["Idioma italiano"], added: [] },
};

const renderBlock = (extra: object = {}) =>
  render(<ul><BlockRenderer block={{ kind: "resume-preview", data: { ...data, ...extra } }} /></ul>);
const button = (name: RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const ok = () => vi.fn(async () => Response.json(review));

describe("bloque resume-preview", () => {
  it("enseña el PDF, el plan, las diferencias y los avisos junto a la decisión", async () => {
    const fetchFn = ok();
    vi.stubGlobal("fetch", fetchFn);
    renderBlock();
    expect(screen.getByTitle("Vista previa del CV propuesto").getAttribute("src")).toContain(`/api/assistant/proposals/${data.id}/preview`);
    expect(await screen.findByText("Backend primero")).toBeTruthy();
    for (const text of ["La oferta pide APIs", "Experiencia con APIs", "NestJS", "Kubernetes", "Stripe", "Texto de antes", "Texto de después"]) {
      expect(screen.getByText(text)).toBeTruthy();
    }
    expect(screen.getByText(/Idiomas: Sección completa/)).toBeTruthy();
    expect(screen.getByText(/Secciones: Experiencia/)).toBeTruthy();
    expect(fetchFn).toHaveBeenCalledWith(`/api/assistant/proposals/${data.id}/version`);
    expect(button(/Confirmar/).disabled).toBe(false);
  });

  it("avisa de lo que falta de tu CV original", async () => {
    vi.stubGlobal("fetch", ok());
    renderBlock();
    expect(await screen.findByText("De tu CV, sin usar (1)")).toBeTruthy();
    expect(screen.getByText("Idioma italiano")).toBeTruthy();
  });

  it("lo quitado va primero, entero y fuera del recorte; los recuentos arriba", async () => {
    const long = "Texto reescrito muy largo. ".repeat(80);
    const removed = Array.from({ length: 12 }, (_, i) => ({ section: "Experiencia", text: `Quitado número ${i}` }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ ...review, differences: { ...review.differences, removed, rewritten: [{ section: "Perfil", before: long, after: long }] } })),
    );
    renderBlock();
    const counts = await screen.findByText("Quitado: 12 · Movido: 1 · Reescrito: 1");
    const first = screen.getByText(/Quitado número 0/);
    const last = screen.getByText(/Quitado número 11/);
    const rewrite = screen.getByText("Reescrito: Perfil");
    for (const node of [counts, first, last]) expect(node.closest(".overflow-auto")).toBeNull();
    expect(counts.compareDocumentPosition(first) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(last.compareDocumentPosition(rewrite) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rewrite.closest(".overflow-auto")).toBeTruthy();
  });

  it("mientras carga no deja confirmar, pero sí rechazar", () => {
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
    renderBlock();
    expect(button(/Confirmar/).disabled).toBe(true);
    expect(button(/Rechazar/).disabled).toBe(false);
  });

  it("sin revisión (propuesta antigua) lo dice, conserva el PDF y no deja confirmar", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 404 })));
    renderBlock();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByTitle("Vista previa del CV propuesto")).toBeTruthy();
    expect(button(/Confirmar/).disabled).toBe(true);
    expect(button(/Rechazar/).disabled).toBe(false);
  });

  it("rechazada, ya no ofrece decidir", () => {
    vi.stubGlobal("fetch", ok());
    renderBlock({ status: "REJECTED" });
    expect(screen.queryByRole("button", { name: /Confirmar/ })).toBeNull();
  });

  it("un id que no es UUID no se pinta", () => {
    renderBlock({ id: "../x" });
    expect(screen.queryByTitle("Vista previa del CV propuesto")).toBeNull();
  });
});
