"use client";

import { History, PanelRight, PictureInPicture2, Plus, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAssistant } from "../state/assistant-provider";
import { useActiveScope } from "../state/hooks";
import { useCanDock } from "../state/layout";
import { ChatHeader } from "../ui/chat-header";

/** `page`: en la página no hay formato que cambiar y el historial ya se ve. */
export function ChatHeaderBar({ titleId, page, onClose }: { titleId?: string; page?: boolean; onClose?: () => void }) {
  const a = useAssistant();
  const scope = useActiveScope();
  const canDock = useCanDock();
  const docked = a.layout === "dock";
  return (
    <ChatHeader
      titleId={titleId}
      title={a.view === "chat" && a.title ? a.title : "Asistente de Chismoso"}
      subtitle={scope ? `Pantalla: ${scope.label}` : null}
      icon={<Sparkles className="size-4 text-primary" aria-hidden />}
    >
      {canDock && !page && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={docked ? "Volver a ventana flotante" : "Fijar el chat a la derecha"}
          title={docked ? "Volver a ventana flotante" : "Fijar a la derecha"}
          onClick={() => a.setLayout(docked ? "widget" : "dock")}
        >
          {docked ? <PictureInPicture2 /> : <PanelRight />}
        </Button>
      )}
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Nueva conversación" onClick={a.newChat} disabled={a.running} className={page ? "md:hidden" : undefined}>
        <Plus />
      </Button>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Historial de conversaciones" onClick={a.showHistory} className={page ? "md:hidden" : undefined}>
        <History />
      </Button>
      {onClose && (
        <Button type="button" variant="ghost" size="icon-sm" aria-label="Cerrar asistente" onClick={onClose}>
          <X />
        </Button>
      )}
    </ChatHeader>
  );
}
