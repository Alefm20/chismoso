"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { usePathname } from "next/navigation";
import {
  FALLBACK_SCOPE,
  readStoredSessionId,
  resolveScope,
  writeStoredSessionId,
  type AssistantModelInfo,
  type AssistantScopeInfo,
  type AssistantSuggestion,
} from "@/lib/api/assistant-types";
import {
  cancelAssistantRun,
  createAssistantSession,
  deleteAssistantSession,
  getAssistantScopes,
  getAssistantSession,
  getAssistantStatus,
  getAssistantSuggestions,
} from "@/server-actions/assistant";
import { DATA_CHANGING_TOOLS } from "@/lib/api/data-changing-tools";
import { claimBrowser } from "@/lib/session/browser-person";
import { ApiError } from "@/lib/api/api-errors";
import type { AccessLost } from "../ui/access-note";
import { streamMessage, uploadAttachments } from "./api";
import { ComposerProvider } from "./composer-context";
import { PlanActivityProvider } from "./plan-activity-provider";
import { useRefreshScreen } from "./use-refresh-screen";
import { screenGoneText, screenOf } from "./screen";
import { readLayout, writeLayout, type AssistantLayout } from "./layout";
import {
  applyEvent,
  httpErrorMessage,
  itemsFromMessages,
  uid,
  withBlockPatch,
  withKnowledgeStatus,
  type ChatItem,
} from "./stream";

export type AssistantView = "chat" | "history";

interface AssistantState {
  open: boolean;
  view: AssistantView;
  sessionId: string | null;
  title: string | null;
  items: ChatItem[];
  running: boolean;
  enabled: boolean | null;
  error: string | null;
  /** Se cerró la sesión o cambiaron los permisos: hay que volver a entrar o actualizar. */
  lost: AccessLost | null;
  forgetLost: () => void;
  /** Ámbitos y modelos que publica la API (vacíos hasta abrir el chat). */
  scopes: AssistantScopeInfo[];
  models: AssistantModelInfo[];
  defaultModel: string | null;
  /** Ámbito de la pantalla actual. */
  pageScope: AssistantScopeInfo | null;
  /** Tarjetas del chat vacío de esta pantalla según la API; null mientras no llegan. */
  suggestions: AssistantSuggestion[] | null;
  /** Ámbito de la conversación abierta (null si el chat está en blanco). */
  sessionScope: string | null;
  /** La conversación abierta es de otra pantalla (tools distintas a las de esta). */
  scopeMismatch: boolean;
  /** Modelo elegido; null = el de configuración. */
  model: string | null;
  setModel: (id: string | null) => void;
  setOpen: (open: boolean) => void;
  /** Formato elegido; en pantallas estrechas se muestra siempre flotante. */
  layout: AssistantLayout;
  setLayout: (layout: AssistantLayout) => void;
  toggle: () => void;
  /** Chat en blanco sin abrir el widget ni el panel (cabecera y página). */
  newChat: () => void;
  /** Carga estado, ámbitos y la última conversación sin abrir nada (página). */
  activate: () => void;
  showHistory: () => void;
  /** Vuelve al chat actual desde el historial. */
  showChat: () => void;
  loadSession: (id: string) => Promise<void>;
  /** Envía un mensaje; si el chat está en blanco, crea antes la conversación. */
  /** `false` si no se pudo enviar (para no perder lo escrito). */
  send: (content: string, files?: File[]) => Promise<boolean>;
  /** Abre una conversación nueva en otro ámbito y envía el encargo, sin abrir el panel. `false` si no se pudo enviar o ya hay algo en marcha. */
  start: (scope: string, content: string) => Promise<boolean>;
  /** Borra una conversación del historial. Devuelve el error, si lo hay. */
  deleteSession: (id: string) => Promise<string | null>;
  stop: () => Promise<void>;
  markKnowledge: (itemId: string, index: number, status: string) => void;
  /** Actualiza los datos de un bloque (p. ej. el estado de una propuesta). */
  markBlock: (itemId: string, patch: Record<string, unknown>) => void;
}

const AssistantContextValue = createContext<AssistantState | undefined>(
  undefined,
);

function sessionStorageSafe(): Storage | undefined {
  try {
    return typeof window === "undefined" ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

const lostFor = (status: number | undefined): AccessLost | null => (status === 401 ? "session" : status === 403 ? "permission" : null);

/** `userId`: de quién es lo que se recuerda en este navegador. */
export function AssistantProvider({ userId, children }: { userId: string; children: React.ReactNode }) {
  const [open, setOpenState] = useState(false);
  const [layout, setLayout] = useState<AssistantLayout>("widget");
  // No se guarda nada hasta haber leído lo recordado.
  const [layoutReady, setLayoutReady] = useState(false);
  const [view, setView] = useState<AssistantView>("chat");
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [title, setTitle] = useState<string | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [running, setRunning] = useState(false);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lost, setLostState] = useState<AccessLost | null>(null);
  // Para quien ya está esperando una respuesta y tiene que saber cómo acabó.
  const lostRef = useRef<AccessLost | null>(null);
  const setLost = useCallback((next: AccessLost | null) => {
    lostRef.current = next;
    setLostState(next);
  }, []);
  const [scopes, setScopes] = useState<AssistantScopeInfo[]>([]);
  const [models, setModels] = useState<AssistantModelInfo[]>([]);
  const [defaultModel, setDefaultModel] = useState<string | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [sessionScope, setSessionScope] = useState<string | null>(null);
  const [suggestionsByScope, setSuggestionsByScope] = useState<Record<string, AssistantSuggestion[]>>({});
  const abortRef = useRef<AbortController | null>(null);
  const restoredRef = useRef(false);
  const pathname = usePathname();
  const refreshScreen = useRefreshScreen();

  // Ámbito de la pantalla: qué tools y qué prompt usa un chat nuevo aquí.
  const pageKey = resolveScope(pathname, scopes);
  const pageScope = scopes.find((s) => s.key === pageKey) ?? null;
  const scopeMismatch =
    sessionId !== null && sessionScope !== null && sessionScope !== pageKey;
  const suggestions = suggestionsByScope[pageKey] ?? null;

  // Tarjetas de la pantalla: se piden con los ámbitos ya cargados, una vez por
  // ámbito (un chat nuevo las vuelve a pedir). Si fallan, quedan las fijas.
  const haveScopes = scopes.length > 0;
  const haveSuggestions = suggestions !== null;
  useEffect(() => {
    if (!haveScopes || haveSuggestions) return;
    let live = true;
    void getAssistantSuggestions(pageKey).then((r) => {
      if (live && r.error === null)
        setSuggestionsByScope((prev) => ({ ...prev, [pageKey]: r.data.suggestions }));
    });
    return () => {
      live = false;
    };
  }, [haveScopes, haveSuggestions, pageKey]);

  // Chat en blanco: sin conversación hasta el primer mensaje.
  const resetToBlank = useCallback(() => {
    writeStoredSessionId(sessionStorageSafe(), null);
    setSessionId(null);
    setSessionScope(null);
    setTitle(null);
    setItems([]);
    setError(null);
    setView("chat");
  }, []);

  const loadSession = useCallback(
    async (id: string) => {
      setError(null);
      const result = await getAssistantSession(id);
      if (result.error !== null) {
        // Solo se olvida si ya no existe (o es de otra persona, que para la API es lo mismo).
        if (result.status === 404) resetToBlank();
        else setError(`No se pudo abrir la última conversación. ${result.error}`);
        return;
      }
      setSessionId(id);
      setSessionScope(result.data.scope ?? FALLBACK_SCOPE);
      setModel(result.data.model ?? null);
      setTitle(result.data.title);
      setItems(itemsFromMessages(result.data.messages));
      setView("chat");
      writeStoredSessionId(sessionStorageSafe(), id);
    },
    [resetToBlank],
  );

  // Al abrir por primera vez: estado de la API y, salvo que se pida una
  // conversación nueva, la última sesión guardada.
  const restoreOnce = useCallback(
    (withSession: boolean) => {
      if (restoredRef.current) return;
      restoredRef.current = true;
      claimBrowser(userId);
      void getAssistantStatus().then((r) =>
        setEnabled(r.error === null ? r.data.enabled : null),
      );
      void getAssistantScopes().then((r) => {
        if (r.error !== null) return;
        setScopes(r.data.scopes);
        setModels(r.data.models);
        setDefaultModel(r.data.defaultModel);
      });
      const stored = withSession
        ? readStoredSessionId(sessionStorageSafe())
        : null;
      if (stored) void loadSession(stored);
    },
    [loadSession, userId],
  );

  // Al desmontarse (otra persona, permiso retirado) no sigue una respuesta de la anterior.
  useEffect(() => () => abortRef.current?.abort(), []);

  const setOpen = useCallback(
    (next: boolean) => {
      setOpenState(next);
      if (next) restoreOnce(true);
    },
    [restoreOnce],
  );

  // Recupera el formato elegido (en el servidor no existe: se lee al montar).
  useEffect(() => {
    const saved = readLayout();
    queueMicrotask(() => {
      // «Flotante» ya es el valor inicial: así no se pisa un cambio recién hecho.
      if (saved.layout === "dock") setLayout("dock");
      if (saved.open) setOpen(true);
      setLayoutReady(true);
    });
  }, [setOpen]);

  useEffect(() => {
    if (layoutReady) writeLayout(layout, open);
  }, [layoutReady, layout, open]);

  const runMessage = useCallback(
    async (id: string, content: string, chosenModel: string | null, files: File[] = []) => {
      setError(null);
      setRunning(true);
      let attachmentIds: string[] = [];
      try {
        attachmentIds = await uploadAttachments(id, files);
      } catch (err) {
        setRunning(false);
        const reason = err instanceof ApiError ? lostFor(err.status) : null;
        if (reason) setLost(reason);
        else setError(`No se pudo adjuntar: ${(err as Error).message}`);
        return false;
      }
      const names = files.map((f) => f.name);
      const bubble = uid();
      setItems((prev) => [...prev, { kind: "user", id: bubble, content, ...(names.length ? { attachments: names } : {}) }]);
      const controller = new AbortController();
      abortRef.current = controller;
      // ¿Alguna herramienta cambió datos que se ven en pantalla?
      let changedData = false;
      let first = true;
      const screen = screenOf(pathname);
      try {
        const result = await streamMessage(
          id,
          // El modelo elegido viaja con el mensaje: la API lo guarda en la sesión.
          {
            content,
            ...(chosenModel ? { model: chosenModel } : {}),
            ...(attachmentIds.length ? { attachmentIds } : {}),
            // Qué ficha se está viendo: la API se lo cuenta al asistente.
            ...(screen ? { screen } : {}),
          },
          controller.signal,
          (events) => {
            setItems((prev) => events.reduce(applyEvent, prev));
            // La API aceptó el mensaje: el aviso anterior ya no vale. El que salga después, sí.
            if (first) setLost(null);
            first = false;
            if (events.some((e) => e.type === "error" && e.code === "access_lost")) setLost(lostRef.current ?? "either");
            for (const e of events)
              if (e.type === "tool_result" && !e.isError && DATA_CHANGING_TOOLS.has(e.name)) changedData = true;
          },
        );
        if (!result.ok) {
          if (result.status === 503) setEnabled(false);
          const reason = lostFor(result.status);
          if (reason) setLost(reason);
          else setError(screenGoneText(result.status, result.message) ?? httpErrorMessage(result.status, result.message));
          // La API no lo aceptó: vuelve al cuadro de escribir.
          setItems((prev) => prev.filter((i) => i.id !== bubble));
          return false;
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError")
          setError("Se perdió la conexión con el asistente.");
      } finally {
        abortRef.current = null;
        setRunning(false);
        // Las pantallas muestran datos del servidor: se vuelven a pedir
        // para que el cambio del chat aparezca sin recargar.
        if (changedData) refreshScreen();
      }
      return true;
    },
    [refreshScreen, setLost, pathname],
  );

  // Se crea la conversación con el primer mensaje (no al abrir), para no llenar el
  // historial de conversaciones vacías. Queda fijada al ámbito y al modelo elegido.
  const begin = useCallback(
    async (scope: string, content: string, files: File[] = []) => {
      setError(null);
      setRunning(true);
      const created = await createAssistantSession({ scope, model });
      if (created.error !== null) {
        setRunning(false);
        const reason = lostFor(created.status);
        if (reason) setLost(reason);
        else setError(`No se pudo crear la conversación: ${created.error}`);
        return false;
      }
      const id = created.data.id;
      setSessionId(id);
      setSessionScope(created.data.scope ?? scope);
      setTitle(created.data.title);
      writeStoredSessionId(sessionStorageSafe(), id);
      const sent = await runMessage(id, content, model, files);
      // Sin sesión, pedir el título llevaría a /login de golpe: ya está el aviso, y sale cuando quiera.
      if (lostRef.current) return sent;
      // La API titula la conversación con el primer mensaje.
      const fresh = await getAssistantSession(id);
      if (fresh.error === null) setTitle(fresh.data.title);
      return sent;
    },
    [runMessage, model, setLost],
  );

  const send = useCallback(
    async (content: string, files: File[] = []) => {
      if (running) return false;
      return sessionId ? runMessage(sessionId, content, model, files) : begin(pageKey, content, files);
    },
    [sessionId, running, runMessage, begin, pageKey, model],
  );

  const start = useCallback(
    async (scope: string, content: string) => {
      if (running) return false;
      // Sin recuperar la última conversación: esta es otra.
      restoreOnce(false);
      resetToBlank();
      return begin(scope, content);
    },
    [running, restoreOnce, resetToBlank, begin],
  );

  const stop = useCallback(async () => {
    // Doble cancelación intencional: abort() corta el stream en el navegador
    // (y, si el proxy propaga req.signal, la API mata el proceso al cerrarse
    // la conexión); el DELETE garantiza la parada en la API aunque esa
    // propagación falle. Si ya no hay nada en marcha, el DELETE da 404 y se
    // ignora (cancelAssistantRun).
    abortRef.current?.abort();
    if (sessionId) await cancelAssistantRun(sessionId);
    setRunning(false);
  }, [sessionId]);

  const newChat = useCallback(() => {
    restoreOnce(false);
    if (!running) {
      resetToBlank();
      // La actividad pudo cambiar desde la última vez.
      setSuggestionsByScope((prev) => {
        const next = { ...prev };
        delete next[pageKey];
        return next;
      });
    }
  }, [running, restoreOnce, resetToBlank, pageKey]);

  const activate = useCallback(() => restoreOnce(true), [restoreOnce]);

  const deleteSession = useCallback(
    async (id: string) => {
      const result = await deleteAssistantSession(id);
      if (result.error !== null) return result.error;
      if (id === sessionId) {
        resetToBlank();
        // Quien estaba en el historial se queda en él.
        setView(view);
      }
      return null;
    },
    [sessionId, view, resetToBlank],
  );

  const onAccess = useCallback((status: 401 | 403) => setLost(lostFor(status)), [setLost]);

  const value = useMemo<AssistantState>(
    () => ({
      open,
      view,
      sessionId,
      title,
      items,
      running,
      enabled,
      error,
      lost,
      forgetLost: () => setLost(null),
      scopes,
      models,
      defaultModel,
      pageScope,
      suggestions,
      sessionScope,
      scopeMismatch,
      model,
      setModel,
      setOpen,
      layout,
      setLayout,
      toggle: () => setOpen(!open),
      newChat,
      activate,
      showHistory: () => setView("history"),
      showChat: () => setView("chat"),
      loadSession,
      send,
      start,
      deleteSession,
      stop,
      markKnowledge: (itemId, index, status) =>
        setItems((prev) => withKnowledgeStatus(prev, itemId, index, status)),
      markBlock: (itemId, patch) =>
        setItems((prev) => withBlockPatch(prev, itemId, patch)),
    }),
    [
      open,
      layout,
      view,
      sessionId,
      title,
      items,
      running,
      enabled,
      error,
      lost,
      scopes,
      models,
      defaultModel,
      pageScope,
      suggestions,
      sessionScope,
      scopeMismatch,
      model,
      setOpen,
      newChat,
      activate,
      loadSession,
      send,
      start,
      deleteSession,
      stop,
      setLost,
    ],
  );

  return (
    <AssistantContextValue.Provider value={value}>
      <ComposerProvider userId={userId}>
        <PlanActivityProvider paused={lost !== null} onAccess={onAccess}>
          {children}</PlanActivityProvider>
      </ComposerProvider>
    </AssistantContextValue.Provider>
  );
}

export function useAssistant() {
  const ctx = useContext(AssistantContextValue);
  if (!ctx)
    throw new Error("useAssistant must be used within an AssistantProvider");
  return ctx;
}

/** Variante opcional: fuera del provider (tests, páginas sueltas) devuelve null. */
export function useOptionalAssistant() {
  return useContext(AssistantContextValue) ?? null;
}
