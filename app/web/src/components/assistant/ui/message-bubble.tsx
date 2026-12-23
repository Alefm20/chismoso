"use client";

import { useState } from "react";
import { Check, Copy, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AttachmentChips } from "./attachments";
import { MarkdownMessage } from "./markdown-message";

// Mensaje de la persona (burbuja a la derecha, texto plano) o del asistente
// (plano, a todo el ancho, con Markdown): como en los chats de referencia.
export function MessageBubble(
  props:
    | { from: "user"; content: string; attachments?: string[] }
    | { from: "assistant"; content: string; footer?: string; streaming?: boolean },
) {
  if (props.from === "user") {
    return (
      <div className="flex justify-end pl-10">
        <div className="max-w-[85%] space-y-1.5 rounded-2xl rounded-br-md bg-muted px-4 py-2.5 text-sm whitespace-pre-wrap break-words text-foreground">
          {props.attachments && <AttachmentChips names={props.attachments} />}
          <div>{props.content}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="group/msg flex gap-3">
      <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden>
        <Sparkles className="size-4" />
      </span>
      <div className="min-w-0 flex-1 text-sm leading-relaxed">
        <MarkdownMessage content={props.content} streaming={props.streaming} />
        {props.content && !props.streaming && <MessageActions content={props.content} footer={props.footer} />}
      </div>
    </div>
  );
}

// Copiar y el detalle (modelo · uso): discretos hasta pasar el ratón o enfocar.
function MessageActions({ content, footer }: { content: string; footer?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-1 flex items-center gap-2 opacity-100 transition-opacity sm:opacity-0 sm:group-hover/msg:opacity-100 sm:focus-within:opacity-100">
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        aria-label={copied ? "Copiado" : "Copiar respuesta"}
        title="Copiar"
        onClick={() => {
          void navigator.clipboard?.writeText(content).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        {copied ? <Check /> : <Copy />}
      </Button>
      {footer && <p className="text-[11px] text-muted-foreground">{footer}</p>}
    </div>
  );
}
