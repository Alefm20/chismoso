"use client";

import { useEffect, useRef } from "react";

// Zona con desplazamiento: sigue al último mensaje cuando cambia `follow`.
// `contentClassName` (página): la zona ocupa todo el ancho, con la barra de
// desplazamiento en el borde, y los mensajes van en una columna interior.
export function ChatBody({
  children,
  busy,
  follow,
  contentClassName,
}: {
  children: React.ReactNode;
  busy?: boolean;
  follow?: unknown;
  contentClassName?: string;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end" });
  }, [follow]);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 py-6" aria-live="polite" aria-busy={busy}>
      {contentClassName ? (
        <div data-testid="chat-column" className={`flex flex-col gap-5 ${contentClassName}`}>
          {children}
          <div ref={endRef} />
        </div>
      ) : (
        <>
          {children}
          <div ref={endRef} />
        </>
      )}
    </div>
  );
}
