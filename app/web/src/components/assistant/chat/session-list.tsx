"use client";

import { useState } from "react";
import { Search } from "lucide-react";
import { useAssistant } from "../state/assistant-provider";
import { useSessionList } from "../state/hooks";
import { DeleteSessionDialog } from "../ui/delete-session-dialog";
import { SessionItem } from "../ui/session-item";
import { filterSessions, groupSessionsByDate } from "./session-groups";

/** Historial agrupado por fecha, con búsqueda por título y borrado en modal. */
export function SessionList({ searchable = false }: { searchable?: boolean }) {
  const a = useAssistant();
  const list = useSessionList();
  const [query, setQuery] = useState("");
  const shown = list.sessions ? filterSessions(list.sessions, query) : null;
  const target = list.sessions?.find((s) => s.id === list.confirming) ?? null;

  return (
    <>
      {searchable && (
        <label className="relative mb-2 block">
          <span className="sr-only">Buscar conversaciones</span>
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar"
            className="h-8 w-full rounded-lg border border-transparent bg-muted/60 pr-2 pl-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30"
          />
        </label>
      )}
      {list.error && (
        <p role="alert" className="p-2 text-sm text-destructive">No se pudo cargar el historial: {list.error}</p>
      )}
      {shown === null && !list.error && <p className="p-2 text-sm text-muted-foreground">Cargando…</p>}
      {list.sessions?.length === 0 && <p className="p-2 text-sm text-muted-foreground">Aún no hay conversaciones.</p>}
      {list.sessions && list.sessions.length > 0 && shown?.length === 0 && (
        <p className="p-2 text-sm text-muted-foreground">Ninguna conversación coincide.</p>
      )}
      {shown &&
        groupSessionsByDate(shown).map((g) => (
          <section key={g.label} aria-label={g.label} className="mb-3">
            <h3 className="px-3 pt-1 pb-1 text-xs font-medium text-muted-foreground">{g.label}</h3>
            <ul className="grid grid-cols-1 gap-0.5">
              {g.sessions.map((s) => (
                <SessionItem
                  key={s.id}
                  session={s}
                  active={s.id === a.sessionId}
                  busy={a.running && s.id === a.sessionId}
                  loadDisabled={a.running}
                  onOpen={() => void a.loadSession(s.id)}
                  onAskDelete={() => list.setConfirming(s.id)}
                />
              ))}
            </ul>
          </section>
        ))}
      <DeleteSessionDialog
        open={target !== null}
        title={target?.title ?? ""}
        deleting={list.deleting}
        error={list.deleteError}
        onCancel={() => list.setConfirming(null)}
        onConfirm={() => target && list.remove(target.id)}
      />
    </>
  );
}
