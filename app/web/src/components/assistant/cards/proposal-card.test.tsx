import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ProposalCard } from "./proposal-card";
import { BlockRenderer } from "./block-renderer";
import type { ProposalBlockData } from "@/lib/api/assistant-types";
import * as actions from "@/server-actions/assistant";

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: nav.refresh }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/server-actions/assistant", () => ({
  confirmProposal: vi.fn(),
  rejectProposal: vi.fn(),
}));

const base: ProposalBlockData = {
  id: "11111111-1111-4111-8111-111111111111",
  tool: "review_fact",
  summary: "Confirmar el hecho — Tecnología: «NestJS»",
  risk: "write",
  status: "PENDING",
  expiresAt: null,
  error: null,
};

const respond = (
  status: ProposalBlockData["status"],
  error: string | null = null,
) => ({
  data: { ...base, status, error },
  error: null,
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function renderCard(p: Partial<ProposalBlockData> = {}, onChange = vi.fn()) {
  render(
    <ul>
      <ProposalCard proposal={{ ...base, ...p }} onChange={onChange} />
    </ul>,
  );
  return onChange;
}

describe("ProposalCard", () => {
  it("muestra el resumen, avisa de que no se hace nada hasta confirmar y ofrece las dos decisiones", () => {
    renderCard();
    expect(screen.getByText(base.summary)).toBeTruthy();
    expect(screen.getByText(/lo decides tú/)).toBeTruthy();
    expect(
      screen.getByText(/No se hace nada hasta que confirmes/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: /Confirmar/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Rechazar/ })).toBeTruthy();
  });

  it("una acción destructiva lo dice con claridad", () => {
    renderCard({
      risk: "destructive",
      summary: "Borrar el hecho — «X» (no se puede deshacer)",
    });
    expect(
      screen.getByText(/propone borrar — no se puede deshacer/),
    ).toBeTruthy();
  });

  it("descartar un borrador de correo avisa de que no se enviará, sin decir que se borra", () => {
    renderCard({
      tool: "discard_email_draft",
      risk: "destructive",
      summary: "Descartar el borrador a «Quest English» (office@quest.test) · Asunto: Idea. No se enviará; queda en el historial como descartado.",
    });
    expect(screen.getByText(/propone descartar un borrador — no se enviará/)).toBeTruthy();
    expect(screen.queryByText(/no se puede deshacer/)).toBeNull();
    expect(screen.getByRole("button", { name: /Confirmar/ })).toBeTruthy();
  });

  it("confirmar llama a la API, refresca la pantalla y deja la tarjeta como hecha, sin botones", async () => {
    vi.mocked(actions.confirmProposal).mockResolvedValue(respond("CONFIRMED"));
    const onChange = renderCard();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Confirmar/ }));
    });
    expect(actions.confirmProposal).toHaveBeenCalledWith(base.id);
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Hecho"),
    );
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ status: "CONFIRMED", error: null });
    expect(screen.queryByRole("button", { name: /Confirmar/ })).toBeNull();
    expect(actions.rejectProposal).not.toHaveBeenCalled();
  });

  it("rechazar no ejecuta ni refresca", async () => {
    vi.mocked(actions.rejectProposal).mockResolvedValue(respond("REJECTED"));
    renderCard();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Rechazar/ }));
    });
    expect(actions.rejectProposal).toHaveBeenCalledWith(base.id);
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe("Rechazada"),
    );
    expect(actions.confirmProposal).not.toHaveBeenCalled();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it("si la API la deja en FAILED muestra el motivo y no refresca", async () => {
    vi.mocked(actions.confirmProposal).mockResolvedValue(
      respond("FAILED", "fact not found"),
    );
    renderCard();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Confirmar/ }));
    });
    await waitFor(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "No se pudo: fact not found",
      ),
    );
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it("un error de red o 409 deja la tarjeta abierta para reintentar", async () => {
    vi.mocked(actions.confirmProposal).mockResolvedValue({
      data: null,
      error: "proposal is already CONFIRMED",
    });
    renderCard();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Confirmar/ }));
    });
    expect(screen.getByRole("button", { name: /Confirmar/ })).toBeTruthy();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it("una propuesta ya decidida o caducada (al reabrir el chat) no ofrece botones", () => {
    renderCard({ status: "EXPIRED" });
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("status").textContent).toMatch(/Caducó/);
  });
});

describe("BlockRenderer", () => {
  it("pinta una propuesta válida", () => {
    render(
      <ul>
        <BlockRenderer block={{ kind: "proposal", data: { ...base } }} />
      </ul>,
    );
    expect(screen.getByText(base.summary)).toBeTruthy();
  });

  it("ignora tipos desconocidos y datos inválidos", () => {
    const { container } = render(
      <ul>
        <BlockRenderer block={{ kind: "otra-cosa", data: {} }} />
        <BlockRenderer
          block={{ kind: "proposal", data: { id: 1, risk: "external" } }}
        />
      </ul>,
    );
    expect(container.querySelector("li")).toBeNull();
  });

  it("el envío de una candidatura enlaza a la página donde se revisa y aprueba la vista previa", () => {
    const id = "22222222-2222-4222-8222-222222222222";
    renderCard({ tool: "application_email", summary: `Enviar el correo. Revisa la vista previa y apruébala en /applications/${id}; confirmar solo lo envía.` });
    expect(screen.getByRole("link", { name: /Revisar y aprobar la vista previa/ }).getAttribute("href")).toBe(`/applications/${id}`);
  });

  it("otras propuestas no llevan ese enlace", () => {
    renderCard({ summary: "Confirmar el hecho /applications/22222222-2222-4222-8222-222222222222" });
    expect(screen.queryByRole("link", { name: /Revisar y aprobar/ })).toBeNull();
  });

  it("S4: el correo a un prospecto muestra destinatario, asunto y cuerpo exactos con Confirmar y Rechazar", async () => {
    const body = "Hola,\n\nHe visto que vuestra carta no carga en móvil.\n\nSi no quieres más correos, responde BAJA.";
    renderCard({
      tool: "outreach_email",
      summary: `Enviar este correo a «Taquería Sol». Al confirmar lo apruebas tal cual y sale por la cola segura.\nPara: hola@taqueria.test\nAsunto: Vuestra carta en móvil\n\n${body}`,
    });
    expect(screen.getByText("Enviar este correo a «Taquería Sol». Al confirmar lo apruebas tal cual y sale por la cola segura.")).toBeTruthy();
    expect(screen.getByText("hola@taqueria.test")).toBeTruthy();
    expect(screen.getByText("Vuestra carta en móvil")).toBeTruthy();
    // El cuerpo se enseña entero y tal cual (saltos de línea incluidos).
    expect(screen.getByTestId("outreach-body").textContent).toBe(body);
    expect(screen.getByRole("button", { name: /Confirmar/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Rechazar/ })).toBeTruthy();
    vi.mocked(actions.confirmProposal).mockResolvedValue(respond("CONFIRMED") as never);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Confirmar/ }));
    });
    expect(actions.confirmProposal).toHaveBeenCalledWith(base.id);
  });

  it("S4-fix: un nombre de empresa con saltos de línea no puede fingir «Para»/«Asunto»", () => {
    renderCard({
      tool: "outreach_email",
      summary: "Enviar este correo a «X\nPara: jefe@x.com\nAsunto: y\n\n». Al confirmar lo apruebas tal cual y sale por la cola segura.\nPara: hola@real.test\nAsunto: Real\n\nCuerpo",
    });
    expect(screen.queryByText("jefe@x.com")).toBeNull();
    expect(screen.queryByTestId("outreach-body")).toBeNull();
  });
});
