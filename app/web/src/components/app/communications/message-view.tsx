"use client"

import { useEffect, useRef, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, MailOpen, Paperclip, Reply } from "lucide-react"
import { toast } from "sonner"
import { cn } from "cn"
import { Badge } from "@/components/ui/badge"
import { Button, buttonVariants } from "@/components/ui/button"
import type { MailMessageDetail } from "@/lib/api/mail-types"
import { markMessageRead } from "@/server-actions/mail"
import { formatDateTime, mailHref, sentViaLabel, type MailSearch } from "./mail-query"
import { isUnread } from "./message-list"

// bodyHtml llega de Gmail SIN sanear. Se aísla en un iframe con sandbox=""
// (sin allow-scripts ni allow-same-origin: sin JS, origen opaco, sin
// formularios, popups ni navegación del documento principal) y una CSP que bloquea recursos remotos (píxeles de
// seguimiento); nunca se inyecta en el documento principal.
const EMAIL_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data: cid:; font-src data:"

// <meta http-equiv="refresh"> no lo cubre la CSP: se elimina antes de pintar.
const META_REFRESH_RE = /<meta\b[^>]*http-equiv\s*=\s*["']?\s*refresh\b[^>]*>/gi

export function stripMetaRefresh(html: string): string {
  return html.replace(META_REFRESH_RE, "")
}

export function buildEmailSrcDoc(html: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${EMAIL_CSP}"><style>body{font-family:system-ui,sans-serif;font-size:14px;margin:0;padding:8px;word-break:break-word}img{max-width:100%;height:auto}</style></head><body>${stripMetaRefresh(html)}</body></html>`
}

export function EmailBody({ message }: { message: Pick<MailMessageDetail, "bodyHtml" | "bodyText"> }) {
  if (message.bodyHtml) {
    return (
      <iframe
        title="Contenido del mensaje"
        sandbox=""
        referrerPolicy="no-referrer"
        srcDoc={buildEmailSrcDoc(message.bodyHtml)}
        className="h-[60vh] min-h-64 w-full rounded-md border bg-white"
      />
    )
  }
  return (
    <pre className="max-h-[60vh] overflow-auto rounded-md border bg-muted/30 p-3 font-sans text-sm whitespace-pre-wrap">
      {message.bodyText || "(mensaje sin contenido)"}
    </pre>
  )
}

export function MessageView({
  message,
  search,
}: {
  message: MailMessageDetail
  search: MailSearch
}) {
  const router = useRouter()
  const headingRef = useRef<HTMLHeadingElement>(null)
  const markedRef = useRef<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const closeHref = mailHref(search, { message: undefined })

  // Foco al abrir el mensaje (lectores de pantalla y teclado).
  useEffect(() => {
    headingRef.current?.focus()
  }, [message.id])

  // Abrir un mensaje no leído lo marca leído (una sola vez por mensaje).
  useEffect(() => {
    if (!isUnread(message) || markedRef.current === message.id) return
    markedRef.current = message.id
    void markMessageRead(message.id, true).then((result) => {
      if (result.error) toast.error(`No se pudo marcar como leído: ${result.error}`)
      else router.refresh()
    })
  }, [message, router])

  function markUnread() {
    startTransition(async () => {
      const result = await markMessageRead(message.id, false)
      if (result.error) {
        toast.error(result.error)
        return
      }
      toast.success("Marcado como no leído")
      router.push(closeHref)
    })
  }

  return (
    <article aria-labelledby="mail-message-subject" className="flex flex-col gap-4 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={closeHref} className={buttonVariants({ variant: "ghost", size: "sm" })}>
          <ArrowLeft aria-hidden /> Volver a la lista
        </Link>
        <div className="ml-auto flex gap-2">
          {message.direction === "INBOUND" && (
            <Button variant="outline" size="sm" disabled={isPending} onClick={markUnread}>
              <MailOpen aria-hidden /> Marcar como no leído
            </Button>
          )}
          <Link
            href={mailHref(search, { filter: "pending", message: undefined })}
            className={buttonVariants({ size: "sm" })}
          >
            <Reply aria-hidden /> Responder
          </Link>
        </div>
      </div>

      <header className="space-y-1">
        <h2
          id="mail-message-subject"
          ref={headingRef}
          tabIndex={-1}
          className="text-lg font-semibold outline-none"
        >
          {message.subject || "(sin asunto)"}
        </h2>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 text-sm">
          <dt className="text-muted-foreground">De</dt>
          <dd>{message.fromAddress}</dd>
          <dt className="text-muted-foreground">Para</dt>
          <dd>{message.toAddresses.join(", ")}</dd>
          <dt className="text-muted-foreground">Fecha</dt>
          <dd>
            <time dateTime={message.sentAt} suppressHydrationWarning>
              {formatDateTime(message.sentAt)}
            </time>
            {message.sentVia && (
              <Badge variant="outline" className="ml-2 font-normal text-muted-foreground">
                Enviado vía {sentViaLabel[message.sentVia]}
              </Badge>
            )}
          </dd>
        </dl>
      </header>

      <EmailBody message={message} />

      {message.attachmentNames.length > 0 && (
        <section aria-label="Adjuntos" className="flex flex-wrap gap-2">
          {message.attachmentNames.map((name) => (
            <Badge key={name} variant="outline">
              <Paperclip aria-hidden /> {name}
            </Badge>
          ))}
        </section>
      )}

      {message.thread.length > 1 && (
        <section aria-labelledby="mail-thread-title" className="space-y-2">
          <h3 id="mail-thread-title" className="text-sm font-medium">
            Hilo ({message.thread.length} mensajes)
          </h3>
          <ol className="space-y-1">
            {message.thread.map((item) => (
              <li key={item.id}>
                <Link
                  href={mailHref(search, { message: item.id })}
                  aria-current={item.id === message.id ? "true" : undefined}
                  className={cn(
                    "flex gap-3 rounded-md px-2 py-1 text-sm hover:bg-muted",
                    item.id === message.id && "bg-muted",
                  )}
                >
                  <span className="w-32 shrink-0 truncate text-muted-foreground">
                    {item.direction === "INBOUND" ? item.fromAddress : "Tú"}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{item.snippet}</span>
                  <time dateTime={item.sentAt} suppressHydrationWarning className="shrink-0 text-xs text-muted-foreground">
                    {formatDateTime(item.sentAt)}
                  </time>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      )}
    </article>
  )
}
