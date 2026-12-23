"use client";

// Una propuesta puesta al día: se pregunta a la API qué puede hacer esta persona con ella y,
// mientras está pendiente, se vuelve a preguntar (no hay canal de eventos de propuestas).
import { useCallback, useEffect, useRef, useState } from "react";
import { isProposalView, type ProposalBlockData, type ProposalView } from "@/lib/api/assistant-types";
import { confirmProposal, rejectProposal } from "@/server-actions/assistant";
import { fetchProposal } from "./api";

export const PROPOSAL_POLL_MS = 15_000;
/** Al confirmarla otra persona pasa a CONFIRMED antes de hacerse: se mira un par de veces más por si falla. */
const LAST_LOOKS = 2;

export type ProposalProblem =
  /** Ya no la ve quien aprueba: otra persona la decidió, o caducó. */
  | "gone"
  | "session"
  | "permission"
  | null;

export function useProposal(initial: ProposalBlockData, { watch = true, stale = false, onDone }: { watch?: boolean; stale?: boolean; /** La confirmó otra persona, o esta en otra pestaña. */ onDone?: () => void } = {}) {
  const [view, setView] = useState<ProposalView | null>(isProposalView(initial) ? initial : null);
  const [problem, setProblem] = useState<ProposalProblem>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [requesterGone, setRequesterGone] = useState(false);
  const [busy, setBusy] = useState<"CONFIRM" | "REJECT" | null>(null);
  const [decidedHere, setDecidedHere] = useState(false);
  // Un estado de React no frena el segundo clic del mismo instante.
  const deciding = useRef(false);
  const alive = useRef(true);
  const sawPending = useRef(initial.status === "PENDING");
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  // La bandeja pasa una versión más nueva.
  const [given, setGiven] = useState(initial);
  if (given !== initial) {
    setGiven(initial);
    if (isProposalView(initial) && !decidedHere) setView(initial);
  }

  const { id } = initial;
  const load = useCallback(async () => {
    const res = await fetchProposal(id);
    // Lo que se está decidiendo aquí manda sobre lo que se preguntó antes.
    if (!alive.current || deciding.current) return;
    if (res.error === null) {
      setView(res.data);
      setLoadError(null);
      setProblem(null);
      // También en las miradas siguientes: pasa a CONFIRMED antes de hacerse.
      if (res.data.status === "PENDING") sawPending.current = true;
      else if (res.data.status === "CONFIRMED" && sawPending.current) onDoneRef.current?.();
    } else if (res.status === 404) setProblem("gone");
    else if (res.status === 401) setProblem("session");
    else if (res.status === 403) setProblem("permission");
    else setLoadError(res.error);
  }, [id]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const status = view?.status ?? initial.status;
  const pending = status === "PENDING" && (view === null || view.canConfirm || view.canReject);
  const settled = decidedHere || problem !== null;
  const missing = view === null;

  // La del chat no trae los permisos: se piden al montar.
  useEffect(() => {
    if (missing) queueMicrotask(() => void load());
  }, [missing, load]);

  // Dejó de estar pendiente en la bandeja: se pregunta en qué quedó.
  useEffect(() => {
    if (stale && !settled) queueMicrotask(() => void load());
  }, [stale, settled, load]);

  useEffect(() => {
    if (!watch || settled) return;
    let looks = pending ? Infinity : status === "CONFIRMED" && !missing ? LAST_LOOKS : 0;
    if (looks === 0) return;
    const look = () => {
      if (document.hidden || looks <= 0) return;
      looks--;
      void load();
    };
    const timer = window.setInterval(look, PROPOSAL_POLL_MS);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", look);
    };
  }, [watch, settled, pending, missing, status, load]);

  // A la hora de caducar (como mucho un día) se pregunta, y la API dice que ya no se puede.
  const expiresAt = view?.expiresAt ?? null;
  useEffect(() => {
    if (!pending || settled || expiresAt === null) return;
    const wait = new Date(expiresAt).getTime() - Date.now();
    if (!(wait >= 0 && wait < 2 ** 31 - 1000)) return;
    const timer = window.setTimeout(() => void load(), wait + 1000);
    return () => window.clearTimeout(timer);
  }, [pending, settled, expiresAt, load]);

  /** El resultado, o null si no se pudo decidir (el motivo queda en `actionError` o `problem`). */
  async function decide(decision: "CONFIRM" | "REJECT"): Promise<ProposalView | null> {
    if (deciding.current) return null;
    deciding.current = true;
    setBusy(decision);
    setActionError(null);
    try {
      const res = decision === "CONFIRM" ? await confirmProposal(id) : await rejectProposal(id);
      if (res.error === null) {
        setDecidedHere(true);
        setView(res.data);
        return res.data;
      }
      if (res.code === "REQUESTER_INACTIVE") setRequesterGone(true);
      else if (res.status === 409 || res.status === 404 || res.status === 403) {
        // Cambió mientras se miraba: se pregunta cómo está. Si sigue abierta, el motivo
        // es otro (parada de emergencia, permiso retirado) y se dice.
        const now = await fetchProposal(id);
        if (now.error === null) {
          setView(now.data);
          if (now.data.canConfirm || now.data.canReject) setActionError(res.error);
        } else if (now.status === 404) setProblem("gone");
        else setActionError(res.error);
      } else setActionError(res.error);
      return null;
    } finally {
      deciding.current = false;
      setBusy(null);
    }
  }

  return { view, status, problem, loadError, actionError, requesterGone, busy, decidedHere, reload: load, decide };
}
