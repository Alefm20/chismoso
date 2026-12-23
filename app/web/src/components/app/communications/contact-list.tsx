"use client"

import { useEffect, useRef, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { Search } from "lucide-react"
import { cn } from "cn"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { MailContact, MailContactPage, MailFilter } from "@/lib/api/mail-types"
import { listMailContacts } from "@/server-actions/mail"
import {
  filterLabel,
  handleListKeyDown,
  mailHref,
  relativeDate,
  type MailSearch,
} from "./mail-query"

const SEARCH_DEBOUNCE_MS = 300
const FILTERS: MailFilter[] = ["all", "unread", "pending"]

function ContactItem({
  contact,
  search,
  selected,
}: {
  contact: MailContact
  search: MailSearch
  selected: boolean
}) {
  const title = contact.companyName ?? contact.personName ?? contact.email
  return (
    <li>
      <Link
        data-list-item
        href={mailHref(search, { contact: contact.id, message: undefined })}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex flex-col gap-0.5 rounded-md px-3 py-2 text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring",
          selected && "bg-muted ring-1 ring-border",
        )}
      >
        <span className="flex items-center gap-2">
          <span
            className={cn("min-w-0 flex-1 truncate", contact.unreadCount > 0 && "font-semibold")}
          >
            {title}
          </span>
          {contact.lastMessageAt && (
            <time
              dateTime={contact.lastMessageAt}
              suppressHydrationWarning
              className="shrink-0 text-xs text-muted-foreground"
            >
              {relativeDate(contact.lastMessageAt)}
            </time>
          )}
        </span>
        <span className="truncate text-xs text-muted-foreground">{contact.email}</span>
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {contact.lastMessage
              ? `${contact.lastMessage.direction === "OUTBOUND" ? "Tú: " : ""}${contact.lastMessage.subject} — ${contact.lastMessage.snippet}`
              : "Sin mensajes"}
          </span>
          {contact.unreadCount > 0 && (
            <Badge aria-label={`${contact.unreadCount} sin leer`}>{contact.unreadCount}</Badge>
          )}
          {contact.pendingDrafts > 0 && (
            <Badge
              variant="secondary"
              aria-label={`${contact.pendingDrafts} borradores pendientes de aprobar`}
            >
              {contact.pendingDrafts} pend.
            </Badge>
          )}
        </span>
      </Link>
    </li>
  )
}

export function ContactList({
  initialPage,
  search,
}: {
  initialPage: MailContactPage
  search: MailSearch
}) {
  const router = useRouter()
  // Páginas extra cargadas con "Cargar más", ligadas a la primera página que
  // las originó: si el servidor envía otra (filtro, búsqueda, refresh), se
  // descartan sin efectos.
  const [more, setMore] = useState<{ base: typeof initialPage; items: MailContact[]; cursor: string | null } | null>(null)
  const [loadError, setLoadError] = useState<{ base: typeof initialPage; message: string } | null>(null)
  const extra = more?.base === initialPage ? more : null
  const items = extra ? [...initialPage.items, ...extra.items] : initialPage.items
  const cursor = extra ? extra.cursor : initialPage.nextCursor
  const error = loadError?.base === initialPage ? loadError.message : null
  const [isLoading, startLoading] = useTransition()
  const [query, setQuery] = useState(search.q ?? "")
  const lastPushed = useRef(search.q ?? "")


  // Resincroniza el input si la URL cambia sin teclear (atrás/adelante).
  useEffect(() => {
    if ((search.q ?? "") !== lastPushed.current) {
      lastPushed.current = search.q ?? ""
      setQuery(search.q ?? "")
    }
  }, [search.q])

  useEffect(() => {
    const trimmed = query.trim()
    if (trimmed === lastPushed.current) return
    const timer = setTimeout(() => {
      lastPushed.current = trimmed
      router.replace(mailHref(search, { q: trimmed || undefined }))
    }, SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [query, router, search])

  function loadMore() {
    if (!cursor) return
    startLoading(async () => {
      const result = await listMailContacts({ q: search.q, filter: search.filter, cursor })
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

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label="Buscar contactos"
          placeholder="Buscar por empresa, email o persona"
          className="pl-8"
          value={query}
          maxLength={200}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      <nav aria-label="Filtros de la bandeja" className="flex flex-wrap gap-1">
        {FILTERS.map((filter) => (
          <Link
            key={filter}
            href={mailHref(search, { filter, message: undefined })}
            aria-current={search.filter === filter ? "page" : undefined}
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring",
              search.filter === filter
                ? "border-primary bg-primary text-primary-foreground"
                : "hover:bg-muted",
            )}
          >
            {filterLabel[filter]}
          </Link>
        ))}
      </nav>

      {items.length === 0 ? (
        <p className="px-1 text-sm text-muted-foreground">
          {search.q || search.filter !== "all"
            ? "Ningún contacto coincide con la búsqueda o el filtro."
            : "Todavía no hay contactos. Sincroniza Gmail para traer tus correos."}
        </p>
      ) : (
        <ul
          aria-label="Contactos"
          className="-mx-1 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-1"
          onKeyDown={handleListKeyDown}
        >
          {items.map((contact) => (
            <ContactItem
              key={contact.id}
              contact={contact}
              search={search}
              selected={contact.id === search.contact}
            />
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" className="text-xs text-destructive">
          No se pudieron cargar más contactos: {error}
        </p>
      )}
      {cursor && (
        <Button variant="outline" size="sm" disabled={isLoading} onClick={loadMore}>
          {isLoading ? "Cargando…" : "Cargar más"}
        </Button>
      )}
    </div>
  )
}
