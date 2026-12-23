"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { ChatHeaderBar } from "../chat/chat-header-bar";
import { ChatPanel } from "../chat/chat-panel";
import { AmbientBackground } from "../ui/ambient";
import { useAssistant } from "../state/assistant-provider";
import { LauncherButton } from "./launcher-button";

// Formato flotante (DEC-042 S4): botón abajo a la derecha y ventana encima.
export function FloatingWidget({ fromDock = false }: { fromDock?: boolean }) {
  const a = useAssistant();
  const reduced = useReducedMotion();
  const closed = reduced ? { opacity: 0 } : { opacity: 0, scale: 0.85, y: 24 };
  // Al volver del panel, la ventana se recoge desde el lateral derecho.
  const entering = !reduced && fromDock ? { opacity: 0.4, scale: 1.08, x: 48, y: -32 } : closed;
  return (
    <>
      <AnimatePresence>
        {a.open && (
          <motion.div
            key="assistant-window"
            role="dialog"
            aria-modal="false"
            aria-labelledby="assistant-title"
            onKeyDown={(e) => {
              if (e.key === "Escape") a.setOpen(false);
            }}
            initial={entering}
            animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
            exit={closed}
            transition={{ type: "spring", stiffness: 420, damping: 34 }}
            style={{ transformOrigin: "bottom right" }}
            className={cn(
              "isolate fixed z-50 flex flex-col overflow-hidden border border-border bg-background text-foreground shadow-2xl",
              "inset-0 sm:inset-auto sm:right-6 sm:bottom-24 sm:h-[min(640px,calc(100vh-8rem))] sm:w-[420px] sm:rounded-xl",
            )}
          >
            <ChatHeaderBar titleId="assistant-title" onClose={() => a.setOpen(false)} />
            <AmbientBackground visible={a.view === "chat" && a.items.length === 0 && !a.running} quality="low" dpr={1} />
            <ChatPanel hero variant="compact" />
          </motion.div>
        )}
      </AnimatePresence>
      <LauncherButton className={cn(a.open && "hidden sm:inline-flex")} />
    </>
  );
}
