import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ProposalCard } from "./proposal-card";
import { BlockRenderer } from "./block-renderer";
import type { ProposalBlockData, ProposalView } from "@/lib/api/assistant-types";
import { onDataChange } from "@/lib/api/data-changing-tools";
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
  tool: "una_accion_que_la_web_no_conoce",
  summary: "Poner la tasa del 23 dic 2026 en 420 CUP",
  risk: "write",
  status: "PENDING",
  expiresAt: "2099-01-01T15:00:00.000Z",
  error: null,
};
const VERA = { id: "vera", name: "Vera" };
const ANA = { id: "ana", name: "Ana" };
/** Vera pide; Ana (Dueño) aprueba. */
const view = (over: Partial<ProposalView> = {}): ProposalView => ({
  ...base,
  createdAt: "2026-12-23T14:00:00.000Z",
  decidedAt: null,
  requestedBy: VERA,
  decidedBy: null,
  mine: false,
  canConfirm: true,
  canReject: true,
  ...over,
});
const waiting = { mine: true, canConfirm: false, canReject: true };
const closed = { canConfirm: false, canReject: false };

// Lo que responde GET /api/assistant/proposals/:id en cada momento.
let server: () => Response;
const fetchMock = vi.fn(async () => server());
const ok = (over: Partial<ProposalView> = {}) => ({ data: view(over), error: null }) as const;
const fail = (status: number, error: string, code: string | null = null) => ({ data: null, error, status, code }) as const;

beforeEach(() => {
  server = () => Response.json(view());
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderCard(p: Partial<ProposalView> = {}, onChange = vi.fn()) {
  render(
    <ul>
      <ProposalCard proposal={view(p)} onChange={onChange} />
    </ul>,
  );
  return onChange;
}
const button = (name: RegExp) => screen.queryByRole("button", { name });
const click = (name: RegExp) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const status = () => screen.getByRole("status").textContent;

describe("lo que se ve antes de decidir", () => {
  it("resumen, riesgo, quién la pidió y cuándo caduca, sin conocer la acción", () => {
    renderCard();
    expect(screen.getByText(base.summary)).toBeTruthy();
    expect(screen.getByText("Cambia datos")).toBeTruthy();
    expect(screen.getByText(/La pidió Vera/)).toBeTruthy();
    expect(screen.getByText(/Caduca el 1 ene 2099, 10:00/)).toBeTruthy();
    expect(status()).toMatch(/No se hace nada hasta que confirmes/);
    expect(button(/Confirmar/)).toBeTruthy();
    expect(button(/Rechazar/)).toBeTruthy();
    expect(screen.queryByText(/una_accion_que/)).toBeNull();
  });

  it("una acción destructiva lo dice con claridad", () => {
    renderCard({ risk: "destructive" });
    expect(screen.getByText("No se puede deshacer")).toBeTruthy();
  });

  it("el resumen se pinta como texto, no como HTML", () => {
    renderCard({ summary: '<img src=x onerror="alert(1)"> [clic](javascript:alert(1))' });
    expect(document.querySelector("img, a")).toBeNull();
    expect(screen.getByText(/<img src=x/)).toBeTruthy();
  });
});

describe("la tarjeta del chat pregunta a la API si esta persona puede confirmar", () => {
  const renderBlock = () => render(<ul><ProposalCard proposal={base} /></ul>);

  it("mientras no lo sabe no ofrece nada; si no puede, dice que espera a quien aprueba", async () => {
    server = () => Response.json(view(waiting));
    renderBlock();
    expect(button(/Confirmar/)).toBeNull();
    await waitFor(() => expect(status()).toMatch(/Espera a quien aprueba/));
    expect(button(/Confirmar/)).toBeNull();
    expect(button(/Retirar/)).toBeTruthy();
  });

  it("si puede, aparece Confirmar", async () => {
    server = () => Response.json(view({ mine: true }));
    renderBlock();
    await waitFor(() => expect(button(/Confirmar/)).toBeTruthy());
  });

  it("si no se pudo preguntar, lo dice y deja reintentar", async () => {
    server = () => new Response("", { status: 502 });
    renderBlock();
    await waitFor(() => expect(screen.getByRole("alert")).toBeTruthy());
    expect(button(/Confirmar/)).toBeNull();
    server = () => Response.json(view({ mine: true }));
    await click(/Reintentar/);
    await waitFor(() => expect(button(/Confirmar/)).toBeTruthy());
  });

  it("al reabrir el chat dice en qué quedó y quién la decidió", async () => {
    server = () => Response.json(view({ ...closed, mine: true, status: "REJECTED", decidedBy: ANA }));
    render(<ul><ProposalCard proposal={{ ...base, status: "REJECTED" }} /></ul>);
    await waitFor(() => expect(status()).toBe("Rechazada por Ana"));
    expect(button(/./)).toBeNull();
  });
});

describe("quien aprueba pero no puede hacer esa acción", () => {
  it("la puede rechazar, no confirmar, y sabe por qué", () => {
    renderCard({ canConfirm: false });
    expect(button(/Confirmar/)).toBeNull();
    expect(button(/Rechazar/)).toBeTruthy();
    expect(status()).toMatch(/Tu rol no incluye esta acción/);
  });
});

describe("decidir", () => {
  it("confirmar llama a la API una vez aunque se haga doble clic, refresca y queda hecha", async () => {
    let finish = (_: ReturnType<typeof ok>) => {};
    vi.mocked(actions.confirmProposal).mockReturnValue(new Promise((r) => (finish = r)));
    const onChange = renderCard();
    const confirm = screen.getByRole("button", { name: /Confirmar/ });
    act(() => {
      confirm.click();
      confirm.click();
      screen.getByRole("button", { name: /Rechazar/ }).click();
    });
    await act(async () => finish(ok({ ...closed, status: "CONFIRMED", decidedBy: ANA })));
    expect(actions.confirmProposal).toHaveBeenCalledExactlyOnceWith(base.id);
    expect(actions.rejectProposal).not.toHaveBeenCalled();
    expect(status()).toBe("Hecho");
    expect(document.activeElement).toBe(screen.getByRole("status"));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ status: "CONFIRMED", error: null });
    expect(button(/./)).toBeNull();
  });

  it("rechazar no ejecuta ni refresca", async () => {
    vi.mocked(actions.rejectProposal).mockResolvedValue(ok({ ...closed, status: "REJECTED", decidedBy: ANA }));
    renderCard();
    await click(/Rechazar/);
    expect(status()).toBe("Rechazada");
    expect(actions.confirmProposal).not.toHaveBeenCalled();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it("si la acción falla al hacerse, muestra el motivo y no refresca", async () => {
    vi.mocked(actions.confirmProposal).mockResolvedValue(ok({ ...closed, status: "FAILED", error: "la tasa ya existe" }));
    renderCard();
    await click(/Confirmar/);
    expect(status()).toBe("No se pudo hacer: la tasa ya existe");
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it("otra persona se adelantó: 409, y para quien aprueba la propuesta ya da 404", async () => {
    vi.mocked(actions.confirmProposal).mockResolvedValue(fail(409, "la propuesta ya está CONFIRMED"));
    server = () => Response.json({}, { status: 404 });
    renderCard();
    await click(/Confirmar/);
    await waitFor(() => expect(status()).toMatch(/Ya no está pendiente: otra persona la decidió o caducó/));
    expect(button(/./)).toBeNull();
    // El texto de la API trae el código del estado: no se enseña.
    expect(document.body.textContent).not.toContain("CONFIRMED");
  });

  it("quien la pidió ya no tiene acceso: lo explica y solo deja rechazar", async () => {
    vi.mocked(actions.confirmProposal).mockResolvedValue(fail(409, "texto de la API", "REQUESTER_INACTIVE"));
    renderCard();
    await click(/Confirmar/);
    await waitFor(() => expect(status()).toMatch(/ya no tiene acceso/));
    expect(button(/Confirmar/)).toBeNull();
    expect(button(/Rechazar/)).toBeTruthy();
  });

  it("un fallo pasajero lo dice y deja la tarjeta abierta", async () => {
    vi.mocked(actions.confirmProposal).mockResolvedValue(fail(0, "Algo ha fallado. Prueba otra vez."));
    renderCard();
    await click(/Confirmar/);
    expect(screen.getByRole("alert").textContent).toContain("Algo ha fallado");
    expect(button(/Confirmar/)).toBeTruthy();
  });
});

describe("la pantalla abierta se pone al día", () => {
  const listen = () => {
    const changed = vi.fn();
    stop = onDataChange(changed);
    return changed;
  };
  let stop = () => {};
  afterEach(() => stop());

  it("al confirmar aquí avisa a las pantallas que piden sus datos en el navegador", async () => {
    vi.mocked(actions.confirmProposal).mockResolvedValue(ok({ ...closed, status: "CONFIRMED", decidedBy: ANA }));
    const changed = listen();
    renderCard();
    await click(/Confirmar/);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("también cuando la confirma otra persona; si la rechaza, no", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const changed = listen();
    renderCard(waiting);
    server = () => Response.json(view({ ...closed, mine: true, status: "CONFIRMED", decidedBy: ANA }));
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(changed).toHaveBeenCalledTimes(1);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    cleanup();
    changed.mockClear();
    server = () => Response.json(view(waiting));
    renderCard(waiting);
    server = () => Response.json(view({ ...closed, mine: true, status: "REJECTED", decidedBy: ANA }));
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(changed).not.toHaveBeenCalled();
  });

  it("una que ya estaba hecha al abrir el chat no refresca nada", async () => {
    const changed = listen();
    server = () => Response.json(view({ ...closed, mine: true, status: "CONFIRMED", decidedBy: ANA }));
    render(<ul><ProposalCard proposal={{ ...base, status: "CONFIRMED" }} /></ul>);
    await waitFor(() => expect(status()).toMatch(/La confirmó Ana/));
    expect(changed).not.toHaveBeenCalled();
  });
});

describe("se actualiza sola", () => {
  it("cuando la decide otra persona, dice quién, y deja de preguntar", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderCard(waiting);
    server = () => Response.json(view({ ...closed, mine: true, status: "CONFIRMED", decidedBy: ANA }));
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(status()).toBe("Hecho. La confirmó Ana");
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    const calls = fetchMock.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(fetchMock.mock.calls.length).toBe(calls);
  });

  it("al caducar quita los botones a su hora, sin esperar a la siguiente pregunta", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date("2026-12-23T14:00:00Z") });
    renderCard({ ...waiting, expiresAt: "2026-12-23T14:00:05Z" });
    server = () => Response.json(view({ ...closed, mine: true, expiresAt: "2026-12-23T14:00:05Z" }));
    await act(() => vi.advanceTimersByTimeAsync(7_000));
    expect(status()).toMatch(/Caducó/);
    expect(button(/./)).toBeNull();
  });

  it("sin sesión (401) deja de preguntar y quita los botones", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderCard();
    server = () => Response.json({ message: "x" }, { status: 401 });
    await act(() => vi.advanceTimersByTimeAsync(16_000));
    expect(status()).toMatch(/sesión/);
    expect(button(/Confirmar/)).toBeNull();
    const calls = fetchMock.mock.calls.length;
    await act(() => vi.advanceTimersByTimeAsync(120_000));
    expect(fetchMock.mock.calls.length).toBe(calls);
  });
});

describe("BlockRenderer", () => {
  it("pinta una propuesta válida", async () => {
    render(<ul><BlockRenderer block={{ kind: "proposal", data: { ...base } }} /></ul>);
    expect(screen.getByText(base.summary)).toBeTruthy();
    await waitFor(() => expect(button(/Confirmar/)).toBeTruthy());
  });

  it("ignora tipos desconocidos y datos inválidos", () => {
    const { container } = render(
      <ul>
        <BlockRenderer block={{ kind: "otra-cosa", data: {} }} />
        <BlockRenderer block={{ kind: "proposal", data: { id: 1, risk: "external" } }} />
      </ul>,
    );
    expect(container.querySelector("li")).toBeNull();
  });
});
