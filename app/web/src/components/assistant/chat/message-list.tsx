"use client";

import { BlockRenderer } from "../cards/block-renderer";
import { CompanyCard } from "../cards/company-card";
import { KnowledgeCard } from "../cards/knowledge-card";
import { formatUsage, modelLabel, toolLabel } from "@/lib/api/assistant-types";
import { useAssistant } from "../state/assistant-provider";
import type { ChatItem } from "../state/stream";
import { ChatBody } from "../ui/chat-body";
import { MessageBubble } from "../ui/message-bubble";
import { ErrorNote, SystemNote, ThinkingNote } from "../ui/status-note";
import { ToolGroup } from "../ui/tool-step";

// Ejemplos mientras la API no ha dado los del ámbito.
export const SUGGESTIONS = [
  "Busco clientes para apps o automatizaciones en Valencia",
  "Empresas donde trabajar como desarrollador full-stack en remoto",
  "Ofertas de empleo de React y Node.js",
];

type ToolItem = Extract<ChatItem, { kind: "tool" }>;
export type ChatRowItem = Exclude<ChatItem, ToolItem> | { kind: "tools"; id: string; tools: ToolItem[] };

/** Junta las herramientas seguidas en un solo elemento («tools»). */
export function groupTools(items: ChatItem[]): ChatRowItem[] {
  const out: ChatRowItem[] = [];
  for (const item of items) {
    if (item.kind !== "tool") {
      out.push(item);
      continue;
    }
    const last = out.at(-1);
    if (last?.kind === "tools") last.tools.push(item);
    else out.push({ kind: "tools", id: item.id, tools: [item] });
  }
  return out;
}

/** ¿Falta algo visible de la respuesta en curso? (sin texto del asistente al final). */
export function awaitingText(items: ChatItem[]): boolean {
  const last = items.at(-1);
  return !last || last.kind === "user" || last.kind === "tool" || (last.kind === "assistant" && !last.content);
}

// Qué hace bajar la vista al final: un mensaje nuevo o texto que llega a la
// última respuesta. Las tarjetas que se actualizan (guardar, añadir,
// confirmar) crean una lista nueva pero no cambian esta clave.
export function followKey(items: ChatItem[]): string {
  const last = items.at(-1);
  return `${items.length}:${last?.kind === "assistant" ? last.content.length : 0}`;
}

export function MessageList({ contentClassName }: { contentClassName?: string } = {}) {
  const a = useAssistant();
  return (
    <ChatBody busy={a.running} follow={followKey(a.items)} contentClassName={contentClassName}>
      {groupTools(a.items).map((item, i, all) => (
        // Solo el último mensaje y mientras llega: entrada palabra a palabra y cursor.
        <ChatRow key={item.id} item={item} streaming={a.running && i === all.length - 1} />
      ))}
      {a.running && awaitingText(a.items) && <ThinkingNote />}
      {a.error && <ErrorNote>{a.error}</ErrorNote>}
    </ChatBody>
  );
}

function ChatRow({ item, streaming }: { item: ChatRowItem; streaming: boolean }) {
  const a = useAssistant();
  switch (item.kind) {
    case "user":
      return <MessageBubble from="user" content={item.content} attachments={item.attachments} />;
    case "assistant": {
      const footer = [modelLabel(item.meta?.model, a.models), item.meta?.usage ? formatUsage(item.meta.usage) : null]
        .filter(Boolean)
        .join(" · ");
      return <MessageBubble from="assistant" content={item.content} footer={footer} streaming={streaming} />;
    }
    case "tools":
      return (
        <ToolGroup
          steps={item.tools.map((t) => ({ id: t.id, label: toolLabel[t.name] ?? t.name, done: t.done, isError: t.isError }))}
        />
      );
    case "companies":
      return (
        <ul className="ml-10 grid gap-2" aria-label="Empresas">
          {item.companies.map((c, i) => (
            <CompanyCard key={`${c.name}-${i}`} card={c} itemId={item.id} index={i} />
          ))}
        </ul>
      );
    case "knowledge":
      return (
        <ul className="ml-10 grid gap-2" aria-label="Propuestas para la memoria">
          {item.items.map((k, i) => (
            <KnowledgeCard key={k.id} card={k} itemId={item.id} index={i} />
          ))}
        </ul>
      );
    case "block":
      return (
        <ul className="ml-10 grid gap-2" aria-label="Propuesta del asistente">
          <BlockRenderer block={item.block} onChange={(patch) => a.markBlock(item.id, patch)} />
        </ul>
      );
    case "system":
      return <SystemNote>{item.content}</SystemNote>;
  }
}
