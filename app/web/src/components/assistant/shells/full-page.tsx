"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowLeft, PanelLeft, SquarePen } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";
import { ChatPanel } from "../chat/chat-panel";
import { ResumePane } from "../chat/resume-pane";
import { SessionList } from "../chat/session-list";
import { useAssistant } from "../state/assistant-provider";
import { useActiveScope } from "../state/hooks";
import { AmbientBackground } from "../ui/ambient";

const SIDEBAR_KEY = "findwork.assistant.sidebar";
const SIDEBAR_EVENT = "findwork:assistant-sidebar";

// Preferencia de la barra lateral, recordada en el navegador (abierta por defecto).
function useSidebarPref(): [boolean, (open: boolean) => void] {
  const open = useSyncExternalStore(
    (onChange) => {
      window.addEventListener(SIDEBAR_EVENT, onChange);
      return () => window.removeEventListener(SIDEBAR_EVENT, onChange);
    },
    () => {
      try {
        return window.localStorage.getItem(SIDEBAR_KEY) !== "closed";
      } catch {
        return true;
      }
    },
    () => true,
  );
  function set(next: boolean) {
    try {
      window.localStorage.setItem(SIDEBAR_KEY, next ? "open" : "closed");
    } catch {
      // no se recuerda
    }
    window.dispatchEvent(new Event(SIDEBAR_EVENT));
  }
  return [open, set];
}

// La página /assistant a pantalla completa: historial plegable, el mismo chat
// de siempre sobre un fondo con los colores de la app y el CV en grande.
export function FullPage() {
  const a = useAssistant();
  const scope = useActiveScope();
  const [sidebar, setSidebar] = useSidebarPref();
  const [mobileOpen, setMobileOpen] = useState(false);
  // Al elegir una conversación en móvil, el panel se cierra.
  const [seenSession, setSeenSession] = useState(a.sessionId);
  if (seenSession !== a.sessionId) {
    setSeenSession(a.sessionId);
    setMobileOpen(false);
  }

  useEffect(() => {
    // Si en el widget se estaba viendo el historial, aquí se muestra el chat.
    a.showChat();
    a.activate();
    // Solo al entrar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const toggleSidebar = () => setSidebar(!sidebar);

  const empty = a.items.length === 0 && !a.running;
  const sidebarBody = <ChatSidebar onNew={a.newChat} running={a.running} />;

  return (
    <div className="relative isolate flex h-full min-h-0 flex-1">
      <h1 className="sr-only">Asistente de FindWork</h1>
      <aside
        aria-label="Conversaciones"
        className={cn(
          "hidden shrink-0 flex-col border-r border-border bg-muted/30 backdrop-blur transition-[width] duration-200 md:flex",
          sidebar ? "w-64" : "w-0 overflow-hidden border-r-0",
        )}
      >
        {sidebar && sidebarBody}
      </aside>
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent side="left" className="w-72 gap-0 p-0" showCloseButton={false}>
          <SheetTitle className="sr-only">Conversaciones</SheetTitle>
          {mobileOpen && sidebarBody}
        </SheetContent>
      </Sheet>

      <section aria-label="Chat" className="relative isolate flex min-w-0 flex-1 flex-col">
        <AmbientBackground visible={empty} />
        <header className="flex h-12 shrink-0 items-center gap-1 px-2">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="hidden md:inline-flex"
            aria-label={sidebar ? "Ocultar conversaciones" : "Mostrar conversaciones"}
            aria-expanded={sidebar}
            onClick={toggleSidebar}
          >
            <PanelLeft />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" className="md:hidden" aria-label="Mostrar conversaciones" onClick={() => setMobileOpen(true)}>
            <PanelLeft />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className={cn(sidebar && "md:hidden")}
            aria-label="Nueva conversación"
            disabled={a.running}
            onClick={a.newChat}
          >
            <SquarePen />
          </Button>
          <div className="min-w-0 flex-1 px-1">
            <p className="truncate text-sm font-medium">{a.title ?? (empty ? "" : "Asistente de FindWork")}</p>
          </div>
          {scope && <span className="hidden truncate text-xs text-muted-foreground sm:inline">Pantalla: {scope.label}</span>}
        </header>
        <div className="flex min-h-0 w-full flex-1 flex-col">
          <ChatPanel hero sendOnPick />
        </div>
      </section>
      <ResumePane />
    </div>
  );
}

function ChatSidebar({ onNew, running }: { onNew: () => void; running: boolean }) {
  return (
    <div className="flex h-full min-h-0 w-64 flex-col md:w-64">
      <div className="flex h-12 shrink-0 items-center gap-2 px-3">
        <Image src="/brand/fw-logo.png" width={24} height={24} alt="" className="size-6" />
        <span className="text-sm font-semibold">FindWork</span>
      </div>
      <div className="px-2 pb-2">
        <Button type="button" variant="ghost" className="w-full justify-start gap-2" onClick={onNew} disabled={running}>
          <SquarePen /> Nueva conversación
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        <SessionList searchable />
      </div>
      <div className="border-t border-border p-2">
        <Button variant="ghost" className="w-full justify-start gap-2" nativeButton={false} render={<Link href="/" />}>
          <ArrowLeft /> Volver al dashboard
        </Button>
      </div>
    </div>
  );
}
