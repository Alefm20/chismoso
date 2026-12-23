"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, X, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { SearchLaunch } from "@/lib/api/search-types";
import { getSearchActivity } from "@/server-actions/search";
import { triggerLabel } from "@/components/app/search/labels";

// Lo emite la web al lanzar una búsqueda para que la bandeja consulte ya.
export const SEARCH_LAUNCHED_EVENT = "findwork:search-launched";

const POLL_RUNNING_MS = 3_000;
const POLL_IDLE_MS = 20_000;
const SUCCESS_VISIBLE_MS = 8_000;
// Un éxito terminado antes de abrir la página solo se enseña si es muy reciente.
const SUCCESS_FRESH_MS = 60_000;
const MAX_CARDS = 3;
const DISMISSED_KEY = "findwork.search-activity.dismissed";

export function notifySearchLaunched() {
  window.dispatchEvent(new Event(SEARCH_LAUNCHED_EVENT));
}

export function describeLaunch(launch: SearchLaunch): string {
  if (launch.status === "FAILED") {
    const first = launch.errors[0];
    return first ? `Falló: ${first.message} (${first.source})` : "Falló";
  }
  if (launch.status === "COMPLETED")
    return `Terminada · ${launch.newCount} nuevas`;
  const source = launch.currentSource
    ? `Consultando ${launch.currentSource}…`
    : "En curso…";
  return launch.total > 1
    ? `${source} ${launch.finished} de ${launch.total} fuentes`
    : source;
}

function elapsed(from: string, now: number): string {
  const seconds = Math.max(
    0,
    Math.round((now - new Date(from).getTime()) / 1000),
  );
  if (seconds < 60) return `hace ${seconds} s`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60
    ? `hace ${minutes} min`
    : `hace ${Math.round(minutes / 60)} h`;
}

function readDismissed(): Set<string> {
  try {
    return new Set(
      JSON.parse(
        window.localStorage.getItem(DISMISSED_KEY) ?? "[]",
      ) as string[],
    );
  } catch {
    return new Set();
  }
}

function writeDismissed(keys: Set<string>) {
  try {
    // Solo los últimos: la API no devuelve nada de hace más de 15 min.
    window.localStorage.setItem(
      DISMISSED_KEY,
      JSON.stringify([...keys].slice(-50)),
    );
  } catch {
    // almacenamiento no disponible: se olvida al recargar
  }
}

function LaunchCard({
  launch,
  now,
  onDismiss,
}: {
  launch: SearchLaunch;
  now: number;
  onDismiss: () => void;
}) {
  const running = launch.status === "RUNNING";
  const failed = launch.status === "FAILED";
  // Con una sola fuente no hay avance parcial: barra indeterminada.
  const percent = running
    ? launch.total > 1
      ? Math.round((launch.finished / launch.total) * 100)
      : null
    : 100;
  const description = describeLaunch(launch);

  return (
    <div className="rounded-xl border border-border bg-popover p-3 text-popover-foreground shadow-lg">
      <div className="flex items-start gap-2">
        {running ? (
          <Loader2
            className="mt-0.5 size-4 shrink-0 animate-spin text-muted-foreground"
            aria-hidden
          />
        ) : failed ? (
          <XCircle
            className="mt-0.5 size-4 shrink-0 text-destructive"
            aria-hidden
          />
        ) : (
          <CheckCircle2
            className="mt-0.5 size-4 shrink-0 text-primary"
            aria-hidden
          />
        )}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium" title={launch.name}>
            {launch.name}
          </p>
          <p className="text-xs text-muted-foreground">
            {triggerLabel[launch.trigger]} · {elapsed(launch.startedAt, now)}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={`Cerrar notificación de ${launch.name}`}
          onClick={onDismiss}
        >
          <X />
        </Button>
      </div>

      <div
        role="progressbar"
        aria-label={`Progreso de ${launch.name}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent ?? undefined}
        aria-valuetext={description}
        className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        {percent === null ? (
          <div className="h-full w-1/3 rounded-full bg-primary motion-safe:animate-[search-progress_1.4s_ease-in-out_infinite] motion-reduce:w-full motion-reduce:animate-pulse" />
        ) : (
          <div
            className={`h-full rounded-full transition-[width] duration-500 ${failed ? "bg-destructive" : "bg-primary"}`}
            style={{ width: `${Math.max(percent, running ? 6 : 0)}%` }}
          />
        )}
      </div>

      {failed ? (
        <div role="alert" className="mt-2 space-y-2">
          <p className="text-xs break-words text-destructive">{description}</p>
          {launch.errors.length > 1 && (
            <p className="text-xs text-muted-foreground">
              {launch.errors.length} fuentes con error
            </p>
          )}
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link href="/search" />}
          >
            Ver en el Centro
          </Button>
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground" aria-live="polite">
          {description}
        </p>
      )}
    </div>
  );
}

// Bandeja de búsquedas en curso: sigue cualquier lanzamiento (web, agente o
// programación) y notifica su resultado; los fallos se quedan hasta cerrarlos.
export function SearchActivityTray() {
  const router = useRouter();
  const [launches, setLaunches] = useState<SearchLaunch[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(readDismissed);
  const [autoHidden, setAutoHidden] = useState<Set<string>>(() => new Set());
  // Se fija en cada consulta; no se lee el reloj en el render (prerender de Next).
  const [now, setNow] = useState(0);
  const seenRunning = useRef(new Set<string>());
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // El router en un ref: la consulta periódica no debe reiniciarse si cambia.
  const routerRef = useRef(router);

  useEffect(() => {
    routerRef.current = router;
  }, [router]);

  useEffect(() => {
    let cancelled = false;

    async function poll() {
      if (cancelled) return;
      if (timer.current) clearTimeout(timer.current);
      let anyRunning = false;
      if (typeof document === "undefined" || !document.hidden) {
        try {
          const result = await getSearchActivity();
          if (result.data) {
            let justFinished = false;
            for (const l of result.data) {
              if (l.status === "RUNNING") seenRunning.current.add(l.key);
              else if (seenRunning.current.has(l.key)) {
                seenRunning.current.delete(l.key);
                justFinished = true;
                if (l.status === "COMPLETED") {
                  setTimeout(
                    () => setAutoHidden((prev) => new Set(prev).add(l.key)),
                    SUCCESS_VISIBLE_MS,
                  );
                }
              }
            }
            anyRunning = result.data.some((l) => l.status === "RUNNING");
            setLaunches(result.data);
            setNow(Date.now());
            if (justFinished) routerRef.current.refresh();
          }
        } catch {
          // API caída: se reintenta en la siguiente vuelta sin romper la página.
        }
      }
      if (cancelled) return;
      timer.current = setTimeout(
        () => void poll(),
        anyRunning ? POLL_RUNNING_MS : POLL_IDLE_MS,
      );
    }

    void poll();
    const onLaunched = () => void poll();
    window.addEventListener(SEARCH_LAUNCHED_EVENT, onLaunched);
    return () => {
      cancelled = true;
      window.removeEventListener(SEARCH_LAUNCHED_EVENT, onLaunched);
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  function dismiss(key: string) {
    setDismissed((prev) => {
      const next = new Set(prev).add(key);
      writeDismissed(next);
      return next;
    });
  }

  const visible = launches.filter((l) => {
    if (dismissed.has(l.key) || autoHidden.has(l.key)) return false;
    if (l.status !== "COMPLETED") return true;
    // Un éxito solo se enseña si acaba de terminar (luego se oculta solo).
    const finished = l.finishedAt ? new Date(l.finishedAt).getTime() : 0;
    return now - finished < SUCCESS_FRESH_MS;
  });

  if (visible.length === 0) return null;
  const shown = visible.slice(0, MAX_CARDS);

  return (
    <section
      aria-label="Búsquedas en curso"
      className="fixed inset-x-4 bottom-24 z-40 flex flex-col gap-2 sm:inset-x-auto sm:right-[calc(var(--assistant-dock,0px)+6rem)] sm:bottom-6 sm:w-80"
    >
      {shown.map((l) => (
        <LaunchCard
          key={l.key}
          launch={l}
          now={now}
          onDismiss={() => dismiss(l.key)}
        />
      ))}
      {visible.length > MAX_CARDS && (
        <Button
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link href="/search" />}
        >
          y {visible.length - MAX_CARDS} más en el Centro de búsqueda
        </Button>
      )}
    </section>
  );
}
