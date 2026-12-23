"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ChatHeaderBar } from "../chat/chat-header-bar";
import { ChatPanel } from "../chat/chat-panel";
import { AmbientBackground } from "../ui/ambient";
import { useAssistant } from "../state/assistant-provider";
import { DOCK_WIDTH } from "../state/layout";

// Panel a la derecha, bajo la cabecera: empuja el contenido en vez de taparlo.
export function DockedSidebar() {
  const a = useAssistant();
  const reduced = useReducedMotion();
  // El contenido se queda mientras el panel se cierra.
  const [mounted, setMounted] = useState(a.open);
  if (a.open && !mounted) setMounted(true);

  // Lo que flota abajo a la derecha (avisos) se aparta con esta variable.
  useEffect(() => {
    if (!a.open) return;
    document.documentElement.style.setProperty("--assistant-dock", `${DOCK_WIDTH}px`);
    return () => void document.documentElement.style.removeProperty("--assistant-dock");
  }, [a.open]);

  return (
    <motion.aside
      aria-label="Asistente de Chismoso"
      initial={{ width: 0 }}
      animate={{ width: a.open ? DOCK_WIDTH : 0 }}
      transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 400, damping: 36 }}
      onAnimationComplete={() => {
        if (!a.open) setMounted(false);
      }}
      className="sticky top-14 h-[calc(100vh-3.5rem)] shrink-0 overflow-hidden"
    >
      {(a.open || mounted) && (
        <div className="relative isolate flex h-full flex-col border-l border-border bg-background text-foreground" style={{ width: DOCK_WIDTH }}>
          <ChatHeaderBar onClose={() => a.setOpen(false)} />
          <AmbientBackground visible={a.view === "chat" && a.items.length === 0 && !a.running} quality="low" dpr={1} />
          <ChatPanel hero variant="compact" sendOnPick />
        </div>
      )}
    </motion.aside>
  );
}
