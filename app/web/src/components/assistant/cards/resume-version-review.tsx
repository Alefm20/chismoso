"use client";

import { useEffect, useState } from "react";
import { AlertTriangle } from "lucide-react";
import type { ResumeVersionReviewData, VersionChange } from "@/lib/api/profile-types";

function Terms({ title, items }: { title: string; items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div>
      <p className="text-muted-foreground">{title}</p>
      <ul className="list-disc pl-4">
        {items.map((item, i) => (
          <li key={i}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

function Changes({ title, changes }: { title: string; changes: VersionChange[] }) {
  if (changes.length === 0) return null;
  return <Terms title={`${title} (${changes.length})`} items={changes.map((c) => `${c.section}: ${c.text}`)} />;
}

// Plan de diseño, cambios y avisos de una versión.
export function ResumeVersionReview({ proposalId, onReady }: { proposalId: string; onReady: () => void }) {
  const [review, setReview] = useState<ResumeVersionReviewData | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetch(`/api/assistant/proposals/${proposalId}/version`)
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status));
        const data = (await res.json()) as ResumeVersionReviewData;
        if (!active) return;
        setReview(data);
        onReady();
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [proposalId, onReady]);

  if (failed)
    return (
      <p role="alert" className="text-xs text-destructive">
        No se pudo cargar la revisión de esta versión (puede ser una propuesta antigua): pídela de nuevo al asistente.
      </p>
    );
  if (!review) return <p className="text-xs text-muted-foreground">Cargando la revisión…</p>;

  const { plan, differences, warnings, pages, coverage } = review;
  const { removed, moved, rewritten } = differences;
  return (
    <div className="space-y-2 text-xs break-words">
      {warnings.length > 0 && (
        <div className="rounded-lg border border-destructive/50 p-2">
          <p className="flex items-center gap-1.5 font-medium text-destructive">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
            Términos que no están en tu CV ni en hechos confirmados
          </p>
          <ul className="mt-1 flex flex-wrap gap-1">
            {warnings.map((term) => (
              <li key={term} className="rounded border border-destructive/50 px-1.5">
                {term}
              </li>
            ))}
          </ul>
        </div>
      )}

      {coverage.missing.length + coverage.added.length > 0 && (
        <section aria-label="Frente a tu CV original" className="space-y-1 rounded-lg border border-destructive/50 p-2">
          <h4 className="font-medium">Frente a tu CV original</h4>
          <Terms title={`De tu CV, sin usar (${coverage.missing.length})`} items={coverage.missing} />
          <Terms title={`No sale de tu CV (${coverage.added.length})`} items={coverage.added} />
        </section>
      )}

      <section aria-label="Cambios de esta versión" className="space-y-1 rounded-lg border p-2">
        <h4 className="font-medium">Cambios de esta versión</h4>
        {removed.length + moved.length + rewritten.length === 0 ? (
          <p className="text-muted-foreground">Mismo contenido y orden que tu CV.</p>
        ) : (
          <>
            <p>
              Quitado: {removed.length} · Movido: {moved.length} · Reescrito: {rewritten.length}
            </p>
            {/* Lo quitado nunca queda escondido tras un recorte. */}
            <Changes title="Quitado" changes={removed} />
            {moved.length + rewritten.length > 0 && (
              <div className="max-h-64 space-y-1 overflow-auto" tabIndex={0} role="group" aria-label="Reescrito y movido">
                {rewritten.map((r, i) => (
                  <div key={i}>
                    <p className="text-muted-foreground">Reescrito: {r.section}</p>
                    <p className="whitespace-pre-line text-muted-foreground line-through">{r.before}</p>
                    <p className="whitespace-pre-line">{r.after}</p>
                  </div>
                ))}
                <Changes title="Movido" changes={moved} />
              </div>
            )}
          </>
        )}
      </section>

      <section aria-label="Plan de diseño" className="space-y-1 rounded-lg border p-2">
        <h4 className="font-medium">
          Plan de diseño · Mi diseño · {pages} {pages === 1 ? "página" : "páginas"}
        </h4>
        <p>{plan.approach}</p>
        <p className="text-muted-foreground">{plan.reason}</p>
        <Terms title="Se prioriza" items={plan.prioritized} />
        <Terms title="Palabras clave usadas" items={plan.keywords} />
        <Terms title="La oferta lo pide y tu CV no lo respalda" items={plan.unsupported} />
      </section>
    </div>
  );
}
