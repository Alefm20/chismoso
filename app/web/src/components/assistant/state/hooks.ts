"use client";

// Lógica de las piezas del chat: la interfaz solo pinta lo que devuelven.
import { useEffect, useState, useTransition } from "react";
import { toast } from "sonner";
import type { AssistantCompanyCard, AssistantKnowledgeCard, AssistantSessionSummary } from "@/lib/api/assistant-types";
import { addProposedCompany, listAssistantSessions } from "@/server-actions/assistant";
import { curateKnowledgeNode } from "@/server-actions/knowledge";
import { useAssistant } from "./assistant-provider";
import { useComposer } from "./composer-context";

/** Ámbito en uso: el de la conversación abierta o, en blanco, el de la pantalla. */
export function useActiveScope() {
  const a = useAssistant();
  const key = a.sessionScope ?? a.pageScope?.key ?? null;
  return a.scopes.find((s) => s.key === key) ?? null;
}

export function useSubmitMessage() {
  const a = useAssistant();
  const composer = useComposer();
  return function submit() {
    const content = composer.draft.trim();
    if (!content || a.running) return;
    const sending = composer.files;
    composer.clear();
    void a.send(content, sending).then((sent) => {
      // No se envió: se devuelve lo escrito.
      if (sent === false) composer.restore(content, sending);
    });
  };
}

export function useSessionList() {
  const a = useAssistant();
  const [sessions, setSessions] = useState<AssistantSessionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [deleting, startDelete] = useTransition();

  // Se vuelve a pedir al cambiar de conversación o al terminar una respuesta.
  useEffect(() => {
    let cancelled = false;
    void listAssistantSessions().then((r) => {
      if (cancelled) return;
      if (r.error !== null) setError(r.error);
      else setSessions(r.data);
    });
    return () => {
      cancelled = true;
    };
  }, [a.sessionId, a.title]);

  // Error del último intento de eliminar: se enseña dentro del modal.
  const [deleteError, setDeleteError] = useState<string | null>(null);
  function ask(id: string | null) {
    setDeleteError(null);
    setConfirming(id);
  }

  function remove(id: string) {
    startDelete(async () => {
      const err = await a.deleteSession(id);
      if (err) {
        setDeleteError(err);
        return;
      }
      setConfirming(null);
      setSessions((prev) => prev?.filter((s) => s.id !== id) ?? null);
      toast.success("Conversación eliminada");
    });
  }

  return { sessions, error, confirming, setConfirming: ask, deleting, deleteError, remove };
}

export function useKnowledgeDecision(card: AssistantKnowledgeCard, itemId: string, index: number) {
  const a = useAssistant();
  const [pending, startTransition] = useTransition();
  function decide(decision: "CONFIRM" | "REJECT") {
    startTransition(async () => {
      const result = await curateKnowledgeNode(card.id, { decision });
      if (result.error !== null) {
        toast.error(`No se pudo actualizar la memoria: ${result.error}`);
        return;
      }
      a.markKnowledge(itemId, index, result.data.status);
      toast.success(decision === "CONFIRM" ? "Guardado en la memoria" : "Descartado");
    });
  }
  return { pending, decide };
}

export function useAddCompany(card: AssistantCompanyCard, itemId: string, index: number) {
  const a = useAssistant();
  const [pending, startTransition] = useTransition();
  function add() {
    startTransition(async () => {
      const result = await addProposedCompany(card);
      if (result.error !== null) {
        toast.error(`No se pudo añadir: ${result.error}`);
        return;
      }
      a.markCompanyAdded(itemId, index, result.data);
      toast.success(`${card.name} añadida a Empresas`);
    });
  }
  return { pending, add };
}
