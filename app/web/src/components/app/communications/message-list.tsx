"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { ArrowDownLeft, ArrowUpRight, Paperclip } from "lucide-react"
import { cn } from "cn"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { MailMessage, MailMessagePage } from "@/lib/api/mail-types"
import { listContactMessages } from "@/server-actions/mail"
import { handleListKeyDown, mailHref, relativeDate, sentViaLabel, type MailSearch } from "./mail-query"

export function isUnread(message: Pick<MailMessage, "direction" | "readAt">) {
  return message.direction === "INBOUND" && message.readAt === null
}

function MessageRow({
  message,
  search,
  selected,
}: {
  message: MailMessage
  search: MailSearch
  selected: boolean
}) {
  const unread = isUnread(message)
  const inbound = message.direction === "INBOUND"
  const Icon = inbound ? ArrowDownLeft : ArrowUpRight
  return (
    <li>
      <Link
        data-list-item
        href={mailHref(search, { message: message.id })}
        aria-current={selected ? "true" : undefined}
        data-unread={unread ? "true" : undefined}
        className={cn(
          "grid grid-cols-[auto_1fr_auto] items-center gap-x-3 border-b px-3 py-2 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          selected && "bg-muted",
          unread && "font-semibold",
        )}
      >
        <Icon
          role="img"
          aria-label={inbound ? "Recibido" : "Enviado"}
          className={cn("size-4", inbound ? "text-blue-600 dark:text-blue-400" : "text-muted-foreground")}
        />
        <span className="flex min-w-0 flex-col sm:flex-row sm:items-center sm:gap-3">
          <span className="w-40 shrink-0 truncate">
            {inbound ? message.fromAddress : `Para: ${message.toAddresses.join(", ")}`}
          </span>
          <span className="min-w-0 truncate">
            {message.subject || "(sin asunto)"}
            <span className="font-normal text-muted-foreground"> — {message.snippet}</span>
          </span>
        </span>
        <span className="flex items-center gap-2 text-xs font-normal text-muted-foreground">
          {message.hasAttachments && <Paperclip role="img" aria-label="Con adjuntos" className="size-3.5" />}
          {message.sentVia && (
            <Badge variant="outline" className="font-normal text-muted-foreground">
              {sentViaLabel[message.sentVia]}
            </Badge>
          )}
          <time dateTime={message.sentAt} suppressHydrationWarning>
            {relativeDate(message.sentAt)}
          </time>
          {unread && <span className="sr-only">(no leído)</span>}
        </span>
      </Link>
    </li>
  )
}

export function MessageList({
  contactId,
  initialPage,
  search,
}: {
  contactId: string
  initialPage: MailMessagePage
  search: MailSearch
}) {
  // Páginas extra cargadas con "Cargar más", ligadas a la primera página que
  // las originó: si el servidor envía otra (filtro, búsqueda, refresh), se
  // descartan sin efectos.
  const [more, setMore] = useState<{ base: typeof initialPage; items: MailMessage[]; cursor: string | null } | null>(null)
  const [loadError, setLoadError] = useState<{ base: typeof initialPage; message: string } | null>(null)
  const extra = more?.base === initialPage ? more : null
  const items = extra ? [...initialPage.items, ...extra.items] : initialPage.items
  const cursor = extra ? extra.cursor : initialPage.nextCursor
  const error = loadError?.base === initialPage ? loadError.message : null
  const [isLoading, startLoading] = useTransition()


  function loadMore() {
    if (!cursor) return
    startLoading(async () => {
      const result = await listContactMessages(contactId, cursor)
      if (result.error || !result.data) {
        setLoadError({ base: initialPage, message: result.error ?? "Error inesperado" })
        return
      }
      const page = result.data
      const seen = new Set(items.map((i) => i.id))
      const fresh = page.items.filter((i) => !seen.has(i.id) && seen.add(i.id))
      setMore({ base: initialPage, items: [...(extra?.items ?? []), ...fresh], cursor: page.nextCursor })
      setLoadError(null)
    })
  }

  if (items.length === 0) {
    return (
      <p className="p-4 text-sm text-muted-foreground">
        No hay mensajes con este contacto todavía.
      </p>
    )
  }

  return (
    <div className="flex flex-col">
      <ul aria-label="Mensajes" className="flex flex-col" onKeyDown={handleListKeyDown}>
        {items.map((message) => (
          <MessageRow
            key={message.id}
            message={message}
            search={search}
            selected={message.id === search.message}
          />
        ))}
      </ul>
      {error && (
        <p role="alert" className="p-3 text-xs text-destructive">
          No se pudieron cargar más mensajes: {error}
        </p>
      )}
      {cursor && (
        <Button variant="ghost" size="sm" className="m-2 self-center" disabled={isLoading} onClick={loadMore}>
          {isLoading ? "Cargando…" : "Cargar más"}
        </Button>
      )}
    </div>
  )
}
