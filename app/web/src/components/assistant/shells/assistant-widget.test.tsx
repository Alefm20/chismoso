import { afterEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { PermissionsProvider } from "@/components/ds/permissions/permissions";
import { AssistantProvider, useAssistant } from "../state/assistant-provider";
import {
  applyEvent,
  httpErrorMessage,
  itemsFromMessages,
  type ChatItem,
} from "../state/stream";
import { SUGGESTIONS } from "../chat/message-list";
import { HEADLINES } from "../chat/greetings";
import { AssistantHost } from "./assistant-host";
import { FullPage } from "./full-page";
import * as actions from "@/server-actions/assistant";
import * as knowledgeActions from "@/server-actions/knowledge";
import { DATA_CHANGING_TOOLS } from "@/lib/api/data-changing-tools";

// Una tool inventada: prueba el mecanismo de refresco, no la lista.
DATA_CHANGING_TOOLS.add("tool_de_prueba");

// La actividad de planes tiene sus propios tests; aquí no debe ensuciar el fetch del chat.
const planActivity = vi.hoisted(() => ({
  current: { steps: [], plans: [] } as {
    steps: { planId: string; planTitle: string; order: number; wave: number; subagentType: string; title: string; status: string; startedAt: string | null }[];
    plans: { id: string; title: string; status: string; startedAt: string | null; approvedAt: string | null }[];
  },
}));
vi.mock("../state/plan-activity-provider", () => ({
  PlanActivityProvider: ({ children }: { children: React.ReactNode }) => children,
  usePlanActivity: () => ({ activity: planActivity.current, running: planActivity.current.steps.length, openPlan: () => {} }),
  useOptionalPlanActivity: () => null,
}));

vi.mock("@/server-actions/knowledge", () => ({
  curateKnowledgeNode: vi.fn(async () => ({
    data: { status: "CONFIRMED" },
    error: null,
  })),
}));

vi.mock("@/server-actions/assistant", () => ({
  confirmProposal: vi.fn(),
  rejectProposal: vi.fn(),
  getAssistantStatus: vi.fn(async () => ({
    data: { enabled: true, running: null },
    error: null,
  })),
  getAssistantScopes: vi.fn(async () => ({
    data: {
      scopes: [
        {
          key: "all",
          label: "Todo el sistema",
          paths: ["/assistant"],
          suggestions: ["Pregunta general"],
          tools: [],
        },
        {
          key: "agent",
          label: "Centro del agente",
          paths: ["/agent"],
          suggestions: ["¿Qué planes hay en marcha ahora?"],
          tools: ["list_active_plans"],
          skills: [
            { name: "ingenieria-datos", description: "Ordenar datos" },
            { name: "otra-skill", description: "Otra" },
          ],
        },
      ],
      models: [
        {
          id: "claude-haiku-5-5",
          label: "Haiku 5.5",
          tier: "fast",
          hint: "Rápido",
        },
        {
          id: "claude-sonnet-5-5",
          label: "Sonnet 5.5",
          tier: "balanced",
          hint: "General",
        },
        {
          id: "claude-opus-5-5",
          label: "Opus 5.5",
          tier: "deep",
          hint: "Profundo",
        },
      ],
      defaultModel: "claude-sonnet-5-5",
    },
    error: null,
  })),
  // Sin tarjetas de la API por defecto: el chat usa las fijas del ámbito.
  getAssistantSuggestions: vi.fn(async (scope: string) => ({
    data: { scope, suggestions: [] },
    error: null,
  })),
  listAssistantSessions: vi.fn(async () => ({ data: [], error: null })),
  getAssistantSession: vi.fn(async () => ({ data: null, error: "not found", status: 404 })),
  createAssistantSession: vi.fn(async () => ({
    data: { id: "s1", title: "Nueva conversación", messages: [] },
    error: null,
  })),
  deleteAssistantSession: vi.fn(async () => ({ error: null })),
  cancelAssistantRun: vi.fn(async () => ({ error: null })),
}));

// El ámbito del chat sale de la ruta: cada test fija la suya.
const nav = vi.hoisted(() => ({
  pathname: null as string | null,
  refresh: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ refresh: nav.refresh }),
}));

afterEach(() => {
  nav.pathname = null;
  nav.refresh.mockClear();
  cleanup();
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("applyEvent", () => {
  it("acumula texto, marca herramientas y añade tarjetas", () => {
    let items: ChatItem[] = [{ kind: "user", id: "u", content: "hola" }];
    items = applyEvent(items, { type: "text", delta: "Ho" });
    items = applyEvent(items, { type: "text", delta: "la" });
    items = applyEvent(items, {
      type: "tool_use",
      id: "t1",
      name: "knowledge_context",
      summary: "{}",
    });
    items = applyEvent(items, {
      type: "tool_result",
      id: "t1",
      name: "knowledge_context",
      isError: false,
      summary: "",
    });
    items = applyEvent(items, {
      type: "error",
      message: "Detenido",
      code: "cancelled",
    });
    expect(items.map((i) => i.kind)).toEqual([
      "user",
      "assistant",
      "tool",
      "system",
    ]);
    expect(items[1]).toMatchObject({ content: "Hola" });
    expect(items[2]).toMatchObject({ done: true, isError: false });
  });

  it("reconstruye el historial desde la API", () => {
    const items = itemsFromMessages([
      {
        id: "1",
        role: "USER",
        content: "q",
        toolName: null,
        data: null,
        createdAt: "",
      },
      {
        id: "2",
        role: "TOOL",
        content: "{}",
        toolName: "knowledge_context",
        data: { isError: false },
        createdAt: "",
      },
      {
        id: "3",
        role: "ASSISTANT",
        content: "r",
        toolName: null,
        data: {
          knowledge: [
            {
              id: "k",
              type: "Goal",
              label: "Frontend",
              status: "PENDING",
              known: false,
            },
          ],
        },
        createdAt: "",
      },
    ]);
    expect(items.map((i) => i.kind)).toEqual([
      "user",
      "tool",
      "assistant",
      "knowledge",
    ]);
  });

  it("done adjunta modelo y uso a la última respuesta del turno; no toca turnos anteriores", () => {
    const usage = {
      inputTokens: 2,
      outputTokens: 5,
      cacheReadTokens: 0,
      cacheCreationTokens: 6000,
      costUsd: 0.0014,
      models: ["claude-haiku-5-5"],
    };
    let items: ChatItem[] = [
      { kind: "user", id: "u0", content: "antes" },
      { kind: "assistant", id: "a0", content: "vieja" },
      { kind: "user", id: "u1", content: "ahora" },
    ];
    items = applyEvent(items, { type: "text", delta: "nueva" });
    items = applyEvent(items, {
      type: "done",
      usage,
      model: "claude-sonnet-5-5",
    });
    expect(items[1]).toMatchObject({ content: "vieja" });
    expect((items[1] as { meta?: unknown }).meta).toBeUndefined();
    expect(items[3]).toMatchObject({
      content: "nueva",
      meta: { model: "claude-sonnet-5-5", usage },
    });
    // Sin respuesta de texto en el turno (solo herramientas) no hay dónde colgarlo.
    const only = applyEvent([{ kind: "user", id: "u", content: "x" }], {
      type: "done",
      usage,
    });
    expect(only).toHaveLength(1);
  });

  it("el historial recupera modelo y uso guardados en la respuesta", () => {
    const items = itemsFromMessages([
      {
        id: "3",
        role: "ASSISTANT",
        content: "r",
        toolName: null,
        data: { model: "claude-opus-5-5" },
        createdAt: "",
      },
    ]);
    expect(items[0]).toMatchObject({
      kind: "assistant",
      meta: { model: "claude-opus-5-5" },
    });
  });

  it("block añade una tarjeta y el historial restaura los bloques guardados", () => {
    const data = {
      id: "11111111-1111-4111-8111-111111111111",
      tool: "delete_fact",
      summary: "Borrar el hecho",
      risk: "destructive",
      status: "PENDING",
      expiresAt: null,
      error: null,
    };
    const live = applyEvent([{ kind: "user", id: "u", content: "x" }], {
      type: "block",
      kind: "proposal",
      data,
    });
    expect(live.at(-1)).toMatchObject({
      kind: "block",
      block: { kind: "proposal", data },
    });

    const restored = itemsFromMessages([
      {
        id: "9",
        role: "ASSISTANT",
        content: "Te lo propongo",
        toolName: null,
        data: { blocks: [{ kind: "proposal", data }] },
        createdAt: "",
      },
    ]);
    expect(restored.map((i) => i.kind)).toEqual(["assistant", "block"]);
  });

  it("mensajes de error HTTP en español", () => {
    expect(httpErrorMessage(409)).toMatch(/ocupado con otra petición/);
    expect(httpErrorMessage(503)).not.toMatch(/API|ASSISTANT/);
  });
});

describe("AssistantWidget", () => {
  // Por defecto, una persona que puede decidirlo todo.
  function setup(permissions = ["ia.usar", "ia.aprobar", "cerebro.ver", "cerebro.editar"]) {
    return render(
      <PermissionsProvider permissions={permissions}>
        <AssistantProvider userId="ana">
          <AssistantHost />
        </AssistantProvider>
      </PermissionsProvider>,
    );
  }

  const box = () => screen.getByRole("textbox", { name: "Mensaje para el asistente" }) as HTMLTextAreaElement;

  // Abre el panel y envía un mensaje desde el chat en blanco.
  async function sendFirst(text = "Busco clientes") {
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    fireEvent.change(
      screen.getByRole("textbox", { name: "Mensaje para el asistente" }),
      {
        target: { value: text },
      },
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    });
  }

  it("el indicador «En segundo plano» aparece en el host con el chat cerrado y solo si hay actividad", () => {
    const first = setup();
    expect(screen.queryByTestId("background-indicator")).toBeNull();
    first.unmount();
    planActivity.current = {
      steps: [{ planId: "p1", planTitle: "Plan", order: 1, wave: 1, subagentType: "investigador-web", title: "Buscar", status: "RUNNING", startedAt: null }],
      plans: [{ id: "p1", title: "Plan", status: "RUNNING", startedAt: null, approvedAt: null }],
    };
    try {
      setup();
      expect(screen.getByTestId("background-indicator")).toBeTruthy();
      expect(screen.getByRole("button", { name: /Abrir asistente/ })).toBeTruthy();
    } finally {
      planActivity.current = { steps: [], plans: [] };
    }
  });

  it("abre en blanco, sin formulario, y los ejemplos solo rellenan el texto", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    expect(
      screen.getByRole("dialog", { name: "Asistente de Chismoso" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Empezar/ })).toBeNull();
    // Mismo hero que la página: titular variado y el fondo de ondas.
    const heading = screen.getByRole("heading", { level: 2, name: (n) => (HEADLINES as readonly string[]).includes(n) });
    expect(heading).toBeTruthy();
    expect(screen.getByTestId("ambient-waves")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: SUGGESTIONS[0] }));
    const box = screen.getByRole("textbox", {
      name: "Mensaje para el asistente",
    });
    expect((box as HTMLTextAreaElement).value).toBe(SUGGESTIONS[0]);
    expect(actions.createAssistantSession).not.toHaveBeenCalled();
  });

  it("crea la conversación al enviar el primer mensaje, sin contexto", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('event: done\ndata: {"type":"done"}\n\n')),
    );
    vi.mocked(actions.createAssistantSession).mockClear();
    setup();
    await sendFirst("Hola");
    // Sin ruta conocida (tests) cae en el ámbito `all` y sin modelo elegido.
    expect(actions.createAssistantSession).toHaveBeenCalledWith({
      scope: "all",
      model: null,
    });
    expect(await screen.findByText("Hola")).toBeTruthy();
  });

  it("en /agent el chat usa el ámbito Centro del agente: sugerencias, etiqueta y sesión fijada", async () => {
    nav.pathname = "/agent/runs";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response('event: done\ndata: {"type":"done"}\n\n')),
    );
    vi.mocked(actions.createAssistantSession).mockClear();
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    // Las sugerencias del ámbito sustituyen a las genéricas.
    const suggestion = await screen.findByRole("button", {
      name: "¿Qué planes hay en marcha ahora?",
    });
    expect(screen.queryByRole("button", { name: SUGGESTIONS[0] })).toBeNull();
    expect(screen.getByText("Pantalla: Centro del agente")).toBeTruthy();
    fireEvent.click(suggestion);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    });
    expect(actions.createAssistantSession).toHaveBeenCalledWith({
      scope: "agent",
      model: null,
    });
  });

  describe("temas del chat vacío", () => {
    // Las tools que la API da a esta persona en la pantalla abierta.
    async function withTools(key: "all" | "agent", tools: string[]) {
      const { data } = (await actions.getAssistantScopes()) as { data: { scopes: { key: string; tools: string[] }[] } };
      vi.mocked(actions.getAssistantScopes).mockResolvedValueOnce({
        data: { ...data, scopes: data.scopes.map((s) => (s.key === key ? { ...s, tools } : s)) },
        error: null,
      } as never);
      vi.mocked(actions.createAssistantSession).mockClear();
      nav.pathname = key === "all" ? "/assistant" : "/agent";
    }
    const openWidget = () => fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    const variants = {
      página: () =>
        render(
          <AssistantProvider userId="ana">
            <FullPage />
          </AssistantProvider>,
        ),
      panel: async () => {
        wide();
        setup();
        openWidget();
        await act(async () => {
          fireEvent.click(screen.getByRole("button", { name: "Fijar el chat a la derecha" }));
        });
      },
      widget: () => {
        setup();
        openWidget();
      },
    };

    it.each(["página", "panel", "widget"] as const)("%s: elegir un tema enseña sus acciones, y una acción rellena el cuadro sin enviar", async (variant) => {
      await withTools(variant === "página" ? "all" : "agent", ["search_competitors", "propose_competitor", "get_rate", "knowledge_context"]);
      await variants[variant]();
      const topics = within(await screen.findByRole("group", { name: "Temas" }));
      expect(topics.getAllByRole("button").map((b) => b.textContent)).toEqual(["Competencias", "Tasas", "Memoria y planes"]);
      expect(screen.getByText("Tú confirmas cada cambio.")).toBeTruthy();
      expect(screen.queryByText(/puedo/)).toBeNull();
      // Sin tema, las sugerencias de siempre.
      expect(screen.getByRole("list", { name: "Ejemplos" })).toBeTruthy();

      const topic = topics.getByRole("button", { name: "Competencias" });
      expect(topic.getAttribute("aria-pressed")).toBe("false");
      fireEvent.click(topic);
      expect(topic.getAttribute("aria-pressed")).toBe("true");
      expect(screen.queryByRole("list", { name: "Ejemplos" })).toBeNull();
      expect(within(screen.getByRole("list", { name: "Competencias" })).getAllByRole("button")).toHaveLength(2);
      await act(async () => {
        fireEvent.click(screen.getByRole("button", { name: "Añadir una competencia" }));
      });
      expect(box().value).toMatch(/^Quiero añadir una competencia/);
      expect(document.activeElement).toBe(box());
      expect(actions.createAssistantSession).not.toHaveBeenCalled();

      fireEvent.click(topic);
      expect(topic.getAttribute("aria-pressed")).toBe("false");
      expect(screen.getByRole("list", { name: "Ejemplos" })).toBeTruthy();
    });

    it("con un solo tema propio, sus acciones salen junto a las sugerencias y sin selector", async () => {
      await withTools("agent", ["get_rate", "propose_rate", "knowledge_context", "propose_algo_nuevo"]);
      variants.widget();
      expect(within(await screen.findByRole("list", { name: "Tasas" })).getAllByRole("button")).toHaveLength(2);
      expect(screen.queryByRole("group", { name: "Temas" })).toBeNull();
      expect(screen.getByRole("list", { name: "Ejemplos" })).toBeTruthy();
      expect(screen.queryByText(/algo_nuevo/)).toBeNull();
    });
  });

  it("el selector de modelo muestra el de por defecto y el elegido viaja con el mensaje", async () => {
    nav.pathname = "/agent";
    const fetchMock = vi.fn<typeof fetch>(
      async () => new Response('event: done\ndata: {"type":"done"}\n\n'),
    );
    vi.stubGlobal("fetch", fetchMock);
    vi.mocked(actions.createAssistantSession).mockClear();
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    await screen.findByText("Pantalla: Centro del agente");
    // Por defecto: Sonnet 5.5.
    expect(
      (await screen.findByRole("combobox", { name: "Modelo" })).textContent,
    ).toContain("Sonnet 5.5");
    fireEvent.click(screen.getByRole("combobox", { name: "Modelo" }));
    const option = await screen.findByRole("option", { name: /Haiku 5.5/ });
    // La lista se ajusta al texto (no al ancho del botón) y no tapa el campo.
    const popup = document.querySelector('[data-slot="select-content"]')!;
    expect(popup.className).toContain("w-max");
    expect(popup.className).not.toContain("w-(--anchor-width)");
    expect(popup.getAttribute("data-align-trigger")).toBe("false");
    // Base UI ignora clics que llegan justo al abrir la lista.
    await new Promise((r) => setTimeout(r, 400));
    fireEvent.pointerDown(option);
    fireEvent.mouseDown(option);
    fireEvent.pointerUp(option);
    fireEvent.mouseUp(option);
    fireEvent.click(option);
    fireEvent.change(
      screen.getByRole("textbox", { name: "Mensaje para el asistente" }),
      { target: { value: "hola" } },
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    });
    expect(actions.createAssistantSession).toHaveBeenCalledWith({
      scope: "agent",
      model: "claude-haiku-5-5",
    });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    expect(body).toEqual({ content: "hola", model: "claude-haiku-5-5" });
  });

  it("en una ficha manda cuál se está viendo; en el resto de pantallas, nada", async () => {
    const ID = "7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22";
    for (const [pathname, screenSent] of [
      [`/competitors/${ID}`, { competitorId: ID }],
      [`/products/${ID}`, { productId: ID }],
      ["/products/import", undefined],
      ["/competitors", undefined],
    ] as const) {
      nav.pathname = pathname;
      const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => sseTool("knowledge_context"));
      vi.stubGlobal("fetch", fetchMock);
      setup();
      await sendFirst("¿qué ofrece?");
      expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body)).screen, pathname).toEqual(screenSent);
      cleanup();
      window.localStorage.clear();
    }
  });

  it("si la ficha ya no existe (404), lo explica y lo escrito vuelve al cuadro", async () => {
    nav.pathname = "/competitors/7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22";
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ message: "competencia no encontrada" }, { status: 404 })));
    setup();
    await sendFirst("¿qué ofrece?");
    expect(await screen.findByText(/Esta competencia ya no existe o no tienes permiso/)).toBeTruthy();
    expect(box().value).toBe("¿qué ofrece?");
  });

  it("«/» lista las skills de la pantalla, filtra y se elige con el teclado", async () => {
    nav.pathname = "/agent";
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    await screen.findByText("Pantalla: Centro del agente");
    const box = screen.getByRole("textbox", { name: "Mensaje para el asistente" }) as HTMLTextAreaElement;
    const type = (value: string) => fireEvent.change(box, { target: { value } });
    type("/");
    expect(screen.getAllByRole("option")).toHaveLength(2);
    fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1].getAttribute("aria-selected")).toBe("true");
    type("/ing");
    expect(screen.getAllByRole("option")).toHaveLength(1);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(box.value).toBe("/ingenieria-datos ");
    expect(screen.queryByRole("listbox", { name: "Skills" })).toBeNull();
    // Esc cierra el menú, no el panel.
    type("/");
    fireEvent.keyDown(box, { key: "Escape" });
    expect(screen.queryByRole("listbox", { name: "Skills" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Asistente de Chismoso" })).toBeTruthy();
    type("/zzz");
    expect(screen.getByText("Ninguna skill coincide.")).toBeTruthy();
  });

  it("«/» en una pantalla sin skills lo dice", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Mensaje para el asistente" }), { target: { value: "/" } });
    // Antes de que lleguen las pantallas no se afirma que no haya.
    expect(screen.getByText(/Todavía no han llegado las skills/)).toBeTruthy();
    expect(await screen.findByText("Esta pantalla no tiene skills.")).toBeTruthy();
  });

  // Cuerpo SSE con una herramienta ejecutada (resultado ok o error) y el cierre.
  const sseTool = (name: string, isError = false) =>
    new Response(
      [
        { type: "tool_use", id: "t1", name, summary: "{}" },
        { type: "tool_result", id: "t1", name, isError, summary: "" },
        { type: "done" },
      ]
        .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
        .join(""),
    );

  it("una propuesta del asistente aparece como tarjeta con Confirmar y Rechazar", async () => {
    const data = {
      id: "11111111-1111-4111-8111-111111111111",
      tool: "review_fact",
      summary: "Confirmar el hecho — Tecnología: «NestJS»",
      risk: "write",
      status: "PENDING",
      expiresAt: null,
      error: null,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async (url: string) =>
          // La tarjeta pregunta si esta persona la puede confirmar.
          url.includes("/proposals/") ? Response.json({ ...data, mine: true, canConfirm: true, canReject: true, createdAt: "2026-12-23T14:00:00Z", decidedAt: null, requestedBy: null, decidedBy: null }) :
          new Response(
            [{ type: "block", kind: "proposal", data }, { type: "done" }]
              .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
              .join(""),
          ),
      ),
    );
    setup();
    await sendFirst("confirma NestJS");
    expect(await screen.findByText(data.summary)).toBeTruthy();
    expect(await screen.findByRole("button", { name: /Confirmar/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Rechazar/ })).toBeTruthy();
  });

  it("refresca la pantalla cuando una herramienta cambió datos (la pantalla muestra el cambio sin recargar)", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => sseTool("tool_de_prueba")),
    );
    setup();
    await sendFirst("añade NestJS a mi stack");
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
  });

  it("no refresca si la herramienta solo leyó o falló", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => sseTool("knowledge_context")),
    );
    setup();
    await sendFirst("qué recuerdas");
    // Los pasos se agrupan: el resumen se despliega para ver cada uno.
    fireEvent.click(await screen.findByRole("button", { name: /Usó 1 herramienta/ }));
    await screen.findByText("Consultando la memoria");
    expect(nav.refresh).not.toHaveBeenCalled();
    cleanup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => sseTool("tool_de_prueba", true)),
    );
    setup();
    window.localStorage.clear();
    await sendFirst("añade NestJS");
    fireEvent.click(await screen.findByRole("button", { name: /Usó 1 herramienta · 1 con error/ }));
    // Una herramienta que la web aún no conoce no enseña su nombre interno.
    await screen.findByText(/Consultando datos/);
    expect(screen.queryByText(/tool_de_prueba/)).toBeNull();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it("avisa si la conversación abierta es de otra pantalla y ofrece abrir una nueva", async () => {
    nav.pathname = "/settings";
    vi.mocked(actions.getAssistantSession).mockResolvedValueOnce({
      data: {
        id: "s5",
        title: "Charla del agente",
        status: "IDLE",
        createdAt: "",
        updatedAt: "",
        context: {},
        claudeSessionId: null,
        scope: "agent",
        model: null,
        messages: [],
      },
      error: null,
    });
    window.localStorage.setItem("chismoso.persona", "ana");
    window.localStorage.setItem("findwork.assistant.sessionId", "s5");
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    expect(
      await screen.findByText(/Esta conversación es de «Centro del agente»/),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Nueva aquí" })).toBeTruthy();
  });

  describe("nota de una conversación de otra pantalla", () => {
    const openSaved = async (scope: string) => {
      nav.pathname = "/settings";
      vi.mocked(actions.getAssistantSession).mockResolvedValueOnce({
        data: { id: "s6", title: "Charla guardada", status: "IDLE", createdAt: "", updatedAt: "", context: {}, claudeSessionId: null, scope, model: null, messages: [] },
        error: null,
      });
      window.localStorage.setItem("chismoso.persona", "ana");
    window.localStorage.setItem("findwork.assistant.sessionId", "s6");
      setup();
      fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
      await screen.findByText("Charla guardada");
    };

    it("si la pantalla ya no existe, dice que solo se consulta y ofrece abrir una nueva", async () => {
      await openSaved("retirada");
      expect(
        await screen.findByText(
          "Esta conversación es de una pantalla que ya no existe: aquí solo puedes consultar la memoria y los planes.",
        ),
      ).toBeTruthy();
      expect(screen.getByRole("button", { name: "Nueva aquí" })).toBeTruthy();
      expect(screen.queryByText(/retirada|conserva sus herramientas/)).toBeNull();
    });

    it("si la pantalla existe, da su nombre", async () => {
      await openSaved("agent");
      expect(await screen.findByText(/es de «Centro del agente» y conserva sus herramientas/)).toBeTruthy();
    });

    it("sin la lista de pantallas no dice nada: no se sabe si existe", async () => {
      vi.mocked(actions.getAssistantScopes).mockResolvedValueOnce({ data: { scopes: [], models: [], defaultModel: "" }, error: null });
      await openSaved("agent");
      expect(screen.queryByText(/Esta conversación es de/)).toBeNull();
      expect(screen.queryByRole("button", { name: "Nueva aquí" })).toBeNull();
    });
  });

  it("elimina una conversación del historial con confirmación en un modal", async () => {
    vi.mocked(actions.listAssistantSessions).mockResolvedValueOnce({
      data: [
        {
          id: "s9",
          title: "Clientes Valencia",
          status: "IDLE",
          createdAt: "",
          updatedAt: "2026-11-20T10:00:00Z",
        },
      ],
      error: null,
    });
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Historial de conversaciones" }),
    );
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Opciones de «Clientes Valencia»",
      }),
    );
    fireEvent.click(await screen.findByRole("menuitem", { name: /Eliminar/ }));
    const dialog = await screen.findByRole("alertdialog", { name: "¿Eliminar conversación?" });
    expect(dialog.textContent).toContain("Clientes Valencia");
    expect(actions.deleteAssistantSession).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole("button", { name: /^Eliminar$/ }));
    });
    expect(actions.deleteAssistantSession).toHaveBeenCalledWith("s9");
    await waitFor(() =>
      expect(screen.queryByText("Clientes Valencia")).toBeNull(),
    );
  });

  it("lo que se estaba escribiendo vuelve tras entrar otra vez, y no lo ve otra persona", async () => {
    const box = () => screen.getByRole("textbox", { name: "Mensaje para el asistente" }) as HTMLTextAreaElement;
    const first = setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    fireEvent.change(box(), { target: { value: "a medias" } });
    first.unmount();
    const again = setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    await waitFor(() => expect(box().value).toBe("a medias"));
    again.unmount();
    render(
      <AssistantProvider userId="luis">
        <AssistantHost />
      </AssistantProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    await act(async () => {});
    expect(box().value).toBe("");
  });

  it("un encargo desde una pantalla abre su propia conversación, en su ámbito y sin abrir el panel", async () => {
    window.localStorage.setItem("chismoso.persona", "ana");
    window.localStorage.setItem("findwork.assistant.sessionId", "anterior");
    vi.mocked(actions.getAssistantSession).mockClear();
    vi.mocked(actions.createAssistantSession).mockClear();
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response("", { status: 200, headers: { "Content-Type": "text/event-stream" } }));
    vi.stubGlobal("fetch", fetchMock);
    function Ask() {
      const { start } = useAssistant();
      return <button onClick={() => void start("collection", "Prepara la lectura")}>Encargar</button>;
    }
    render(
      <AssistantProvider userId="ana">
        <Ask />
        <AssistantHost />
      </AssistantProvider>,
    );
    await act(async () => void fireEvent.click(screen.getByText("Encargar")));
    expect(actions.createAssistantSession).toHaveBeenCalledWith({ scope: "collection", model: null });
    expect(actions.getAssistantSession).not.toHaveBeenCalledWith("anterior");
    expect(fetchMock.mock.calls[0][0]).toContain("/sessions/s1/messages");
    expect(String(fetchMock.mock.calls[0][1]?.body)).toContain("Prepara la lectura");
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("la conversación recordada de otra persona ni se pide", async () => {
    window.localStorage.setItem("chismoso.persona", "luis");
    window.localStorage.setItem("findwork.assistant.sessionId", "de-luis");
    vi.mocked(actions.getAssistantSession).mockClear();
    setup();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    });
    expect(actions.getAssistantSession).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("findwork.assistant.sessionId")).toBeNull();
  });

  it("lo escrito sin enviar se conserva al cerrar y volver a abrir", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    const box = () => screen.getByRole("textbox", { name: "Mensaje para el asistente" }) as HTMLTextAreaElement;
    fireEvent.change(box(), { target: { value: "a medias" } });
    fireEvent.click(screen.getByRole("button", { name: "Cerrar asistente" }));
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    expect(box().value).toBe("a medias");
  });

  // Pantalla ancha simulada: jsdom no trae matchMedia.
  const wide = () =>
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: query === "(min-width: 1280px)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));

  it("se fija a la derecha y vuelve a flotante sin perder lo escrito, y lo recuerda", async () => {
    wide();
    const first = setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    const box = () => screen.getByRole("textbox", { name: "Mensaje para el asistente" }) as HTMLTextAreaElement;
    fireEvent.change(box(), { target: { value: "a medias" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Fijar el chat a la derecha" }));
    });
    expect(screen.getByRole("complementary", { name: "Asistente de Chismoso" })).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    expect(box().value).toBe("a medias");
    expect(document.documentElement.style.getPropertyValue("--assistant-dock")).toBe("420px");
    expect(window.localStorage.getItem("findwork.assistant.layout")).toBe("dock-open");
    // Escape no cierra el panel.
    fireEvent.keyDown(box(), { key: "Escape" });
    expect(screen.getByRole("textbox")).toBeTruthy();
    // Al recargar sigue fijado y abierto.
    first.unmount();
    setup();
    expect(await screen.findByRole("button", { name: "Volver a ventana flotante" })).toBeTruthy();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Volver a ventana flotante" }));
    });
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(document.documentElement.style.getPropertyValue("--assistant-dock")).toBe("");
  });

  it("en pantalla estrecha no ofrece fijar y sigue flotante aunque se recuerde el panel", async () => {
    window.localStorage.setItem("findwork.assistant.layout", "dock-open");
    setup();
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Fijar el chat a la derecha" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Volver a ventana flotante" })).toBeNull();
  });

  it("en /assistant: la página usa el ámbito all y no hay widget ni atajo", async () => {
    nav.pathname = "/assistant";
    vi.stubGlobal("fetch", vi.fn(async () => new Response('event: done\ndata: {"type":"done"}\n\n')));
    vi.mocked(actions.createAssistantSession).mockClear();
    vi.mocked(actions.listAssistantSessions).mockResolvedValue({
      data: [{ id: "s9", title: "Charla vieja", status: "IDLE", createdAt: "", updatedAt: "2026-11-20T10:00:00Z" }],
      error: null,
    });
    render(
      <AssistantProvider userId="ana">
        <FullPage />
        <AssistantHost />
      </AssistantProvider>,
    );
    expect(await screen.findByText("Charla vieja")).toBeTruthy();
    expect(await screen.findByText("Pantalla: Todo el sistema")).toBeTruthy();
    // Inmersiva: saludo centrado, historial agrupado y con búsqueda, salida al dashboard.
    // El titular es aleatorio: cualquiera de la lista.
    expect(HEADLINES).toContain(screen.getByRole("heading", { level: 2, name: (n) => (HEADLINES as readonly string[]).includes(n) }).textContent);
    expect(screen.getByRole("region", { name: /^(Hoy|Ayer|Últimos 7 días|Últimos 30 días|Anteriores)$/ })).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar conversaciones" }), { target: { value: "xyz" } });
    expect(screen.getByText("Ninguna conversación coincide.")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox", { name: "Buscar conversaciones" }), { target: { value: "charla" } });
    expect(screen.getByText("Charla vieja")).toBeTruthy();
    expect(screen.getByText("Volver al dashboard").closest("a")?.getAttribute("href")).toBe("/");
    expect(screen.queryByRole("button", { name: /Abrir asistente/ })).toBeNull();
    fireEvent.keyDown(window, { key: "j", ctrlKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("button", { name: /Fijar el chat/ })).toBeNull();
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "hola" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    });
    expect(actions.createAssistantSession).toHaveBeenCalledWith({ scope: "all", model: null });
    vi.mocked(actions.listAssistantSessions).mockResolvedValue({ data: [], error: null });
  });

  const DYNAMIC = { label: "2 propuestas esperan tu aprobación", prompt: "Tengo 2 propuestas esperando aprobación: revisémoslas." };
  const withDynamic = () =>
    vi.mocked(actions.getAssistantSuggestions).mockImplementation(async (scope: string) => ({
      data: { scope, suggestions: [DYNAMIC] },
      error: null,
    }));
  const sentBodies = () =>
    vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String((init as RequestInit).body)) as { content: string });

  it("en /assistant las tarjetas de la API se envían al pulsarlas", async () => {
    nav.pathname = "/assistant";
    withDynamic();
    vi.stubGlobal("fetch", vi.fn(async () => new Response('event: done\ndata: {"type":"done"}\n\n')));
    vi.mocked(actions.createAssistantSession).mockClear();
    render(
      <AssistantProvider userId="ana">
        <FullPage />
      </AssistantProvider>,
    );
    const card = await screen.findByRole("button", { name: DYNAMIC.label });
    expect(actions.getAssistantSuggestions).toHaveBeenCalledWith("all");
    await act(async () => {
      fireEvent.click(card);
    });
    expect(actions.createAssistantSession).toHaveBeenCalledWith({ scope: "all", model: null });
    // Se envía el prompt (no la etiqueta) y es lo que sale en la burbuja.
    expect(sentBodies()[0].content).toBe(DYNAMIC.prompt);
    expect(await screen.findByText(DYNAMIC.prompt)).toBeTruthy();
    vi.mocked(actions.getAssistantSuggestions).mockReset();
  });

  it("en /assistant, si no se puede enviar, la tarjeta deja su texto en el cuadro", async () => {
    nav.pathname = "/assistant";
    withDynamic();
    vi.mocked(actions.createAssistantSession).mockResolvedValueOnce({ data: null, error: "API caída" });
    render(
      <AssistantProvider userId="ana">
        <FullPage />
      </AssistantProvider>,
    );
    const card = await screen.findByRole("button", { name: DYNAMIC.label });
    await act(async () => {
      fireEvent.click(card);
    });
    const box = screen.getByRole("textbox", { name: "Mensaje para el asistente" }) as HTMLTextAreaElement;
    expect(box.value).toBe(DYNAMIC.prompt);
    expect(screen.getByRole("alert").textContent).toMatch(/API caída/);
    vi.mocked(actions.getAssistantSuggestions).mockReset();
  });

  it("en el panel fijado la tarjeta se envía; en el widget solo rellena", async () => {
    wide();
    withDynamic();
    vi.stubGlobal("fetch", vi.fn(async () => new Response('event: done\ndata: {"type":"done"}\n\n')));
    vi.mocked(actions.createAssistantSession).mockClear();
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    // Widget flotante: rellena con el prompt y no crea conversación.
    fireEvent.click(await screen.findByRole("button", { name: DYNAMIC.label }));
    const box = () => screen.getByRole("textbox", { name: "Mensaje para el asistente" }) as HTMLTextAreaElement;
    expect(box().value).toBe(DYNAMIC.prompt);
    expect(actions.createAssistantSession).not.toHaveBeenCalled();
    fireEvent.change(box(), { target: { value: "" } });
    // Panel fijado: la misma tarjeta envía.
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Fijar el chat a la derecha" }));
    });
    const card = await screen.findByRole("button", { name: DYNAMIC.label });
    await act(async () => {
      fireEvent.click(card);
    });
    expect(actions.createAssistantSession).toHaveBeenCalledTimes(1);
    expect(sentBodies()[0].content).toBe(DYNAMIC.prompt);
    vi.mocked(actions.getAssistantSuggestions).mockReset();
  });

  it("en /assistant el scroll ocupa todo el ancho y los mensajes van en una columna; en el widget no", async () => {
    nav.pathname = "/assistant";
    vi.stubGlobal("fetch", vi.fn(async () => new Response('event: done\ndata: {"type":"done"}\n\n')));
    const page = render(
      <AssistantProvider userId="ana">
        <FullPage />
      </AssistantProvider>,
    );
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "hola" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Enviar" }));
    });
    const column = await screen.findByTestId("chat-column");
    expect(column.className).toContain("max-w-3xl");
    // El contenedor con scroll es el padre de la columna y no tiene ancho máximo.
    const scroller = column.parentElement as HTMLElement;
    expect(scroller.className).toContain("overflow-y-auto");
    expect(scroller.className).not.toMatch(/max-w-/);
    expect(scroller.closest(".max-w-3xl")).toBeNull();
    page.unmount();
  });

  it("en el widget los mensajes no van en la columna de la página", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response('event: done\ndata: {"type":"done"}\n\n')));
    setup();
    await sendFirst("hola");
    expect(await screen.findByText("hola")).toBeTruthy();
    expect(screen.queryByTestId("chat-column")).toBeNull();
  });

  it("muestra el error 409 cuando ya hay una ejecución", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ message: "busy" }, { status: 409 })),
    );
    setup();
    await sendFirst();
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(
        /ocupado con otra petición/,
      ),
    );
    // No se envió: vuelve al cuadro y no queda como si estuviera mandado.
    expect(box().value).toBe("Busco clientes");
    expect(screen.queryByText("Busco clientes", { ignore: "textarea" })).toBeNull();
  });

  describe("sesión cerrada o permisos cambiados", () => {
    const reply = (res: () => Response) => vi.stubGlobal("fetch", vi.fn(async () => res()));

    it("401: ofrece volver a entrar en la misma pantalla, y no se pierde lo escrito", async () => {
      nav.pathname = "/agent";
      reply(() => Response.json({ message: "x" }, { status: 401 }));
      const first = setup();
      await sendFirst("pregunta larga");
      expect((await screen.findByRole("alert")).textContent).toMatch(/sesión se ha cerrado.*se guarda/);
      expect(screen.getByRole("link", { name: "Volver a entrar" }).getAttribute("href")).toBe("/login?caducada=1&callbackUrl=%2Fagent");
      expect(box().value).toBe("pregunta larga");
      // Tras entrar otra vez (carga completa).
      first.unmount();
      setup();
      fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
      await waitFor(() => expect(box().value).toBe("pregunta larga"));
    });

    it("403: dice que cambiaron los permisos y deja actualizar la pantalla", async () => {
      reply(() => Response.json({ error: { code: "FORBIDDEN" } }, { status: 403 }));
      setup();
      await sendFirst();
      expect((await screen.findByRole("alert")).textContent).toMatch(/permisos han cambiado/);
      fireEvent.click(screen.getByRole("button", { name: "Actualizar la pantalla" }));
      expect(nav.refresh).toHaveBeenCalled();
      expect(screen.queryByText(/permisos han cambiado/)).toBeNull();
    });

    it("access_lost a mitad de respuesta: se conserva lo que llegó y se explica una sola vez", async () => {
      const events = [{ type: "text", delta: "Voy por" }, { type: "error", code: "access_lost", message: "La respuesta se detuvo porque tu sesión se cerró" }];
      reply(() => new Response(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join("")));
      setup();
      await sendFirst();
      expect(await screen.findByRole("link", { name: "Volver a entrar" })).toBeTruthy();
      expect(await screen.findByText("Voy por")).toBeTruthy();
      expect(screen.getAllByText(/La respuesta se detuvo/)).toHaveLength(1);
    });

    it("access_lost: no pide el título, que sin sesión sacaría a la persona a /login sin avisar", async () => {
      vi.mocked(actions.getAssistantSession).mockClear();
      reply(() => new Response('data: {"type":"error","code":"access_lost","message":"x"}\n\n'));
      setup();
      await sendFirst();
      expect(await screen.findByRole("link", { name: "Volver a entrar" })).toBeTruthy();
      await act(async () => {});
      expect(actions.getAssistantSession).not.toHaveBeenCalled();
    });

    it("si después se puede enviar, el aviso se va", async () => {
      reply(() => Response.json({}, { status: 401 }));
      setup();
      await sendFirst();
      await screen.findByRole("link", { name: "Volver a entrar" });
      reply(() => new Response('data: {"type":"done"}\n\n'));
      await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Enviar" })));
      expect(screen.queryByRole("link", { name: "Volver a entrar" })).toBeNull();
    });
  });

  it("un fallo al abrir la conversación recordada no la olvida", async () => {
    vi.mocked(actions.getAssistantSession).mockResolvedValueOnce({ data: null, error: "Algo ha fallado", status: 0 } as never);
    window.localStorage.setItem("chismoso.persona", "ana");
    window.localStorage.setItem("findwork.assistant.sessionId", "s7");
    setup();
    fireEvent.click(screen.getByRole("button", { name: /Abrir asistente/ }));
    expect((await screen.findByRole("alert")).textContent).toContain("No se pudo abrir la última conversación");
    expect(window.localStorage.getItem("findwork.assistant.sessionId")).toBe("s7");
  });

  it("los fallos internos del modelo se cuentan sin tecnicismos, en directo y en el historial", () => {
    const raw = { message: "Claude terminó inesperadamente (código 1).", code: "process_failed" };
    const text = "El asistente no pudo terminar la respuesta. Prueba otra vez.";
    expect(applyEvent([], { type: "error", ...raw })[0]).toMatchObject({ kind: "system", content: text });
    expect(itemsFromMessages([{ id: "1", role: "SYSTEM", content: raw.message, toolName: null, data: { code: raw.code }, createdAt: "" }])[0]).toMatchObject({ content: text });
  });

  it("streamea la respuesta", async () => {
    const sse =
      'event: text\ndata: {"type":"text","delta":"Mira esto"}\n\n' +
      'event: done\ndata: {"type":"done"}\n\n';
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(sse, {
            headers: { "content-type": "text/event-stream" },
          }),
      ),
    );
    setup();
    await sendFirst();
    expect(await screen.findByText("Mira esto")).toBeTruthy();
  });

  it("quien no cuida la memoria ve lo propuesto, sin botones que darían error", async () => {
    const card = { id: "k1", type: "Goal", label: "Vender más baterías", status: "PENDING", known: false };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(`data: ${JSON.stringify({ type: "knowledge", items: [card] })}\n\n`)));
    setup(["ia.usar"]);
    await sendFirst();
    expect(await screen.findByText(card.label)).toBeTruthy();
    expect(screen.getByText(/Espera a quien cuida la memoria/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Guardar|Descartar/ })).toBeNull();
    expect(screen.queryByText("Ver en el Cerebro")).toBeNull();
  });

  it("muestra la propuesta de memoria y la guarda al confirmar (S7)", async () => {
    const id = "7d0c8a8e-6f53-4c8e-9a43-2a3b1c0f1d22";
    const sse =
      `event: knowledge\ndata: {"type":"knowledge","items":[{"id":"${id}","type":"Exclusion","label":"No trabajar con WordPress","status":"PENDING","known":false}]}\n\n` +
      'event: done\ndata: {"type":"done"}\n\n';
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(sse, {
            headers: { "content-type": "text/event-stream" },
          }),
      ),
    );
    setup();
    await sendFirst("No quiero WordPress");
    expect(await screen.findByText("No trabajar con WordPress")).toBeTruthy();
    expect(screen.getByText(/no se usa como hecho/)).toBeTruthy();
    // Guardar no lleva al final de la conversación: la vista se queda donde está.
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Guardar/ }));
    });
    expect(knowledgeActions.curateKnowledgeNode).toHaveBeenCalledWith(id, {
      decision: "CONFIRM",
    });
    expect(await screen.findByText("En la memoria")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Descartar/ })).toBeNull();
    expect(scroll).not.toHaveBeenCalled();
  });
});
