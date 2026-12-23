// De dónde sale un dato: el nombre de la fuente, el sitio al que lleva y el día en que se vio.
import { ExternalLinkIcon } from "lucide-react"
import { formatDay } from "@/lib/fx/rates"

/** La dirección y su sitio si se puede enlazar: http o https y sin usuario, que serviría para disfrazar el sitio. */
export function webAddress(href: string | null | undefined): { href: string; host: string } | null {
  if (!href || !URL.canParse(href)) return null
  const url = new URL(href)
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return null
  return { href: url.href, host: url.host.replace(/^www\./, "") }
}

export function SourceLink({
  name,
  href,
  date,
}: {
  name: string
  /** Dirección de fuera. Si no es http o https se enseña solo el nombre. */
  href?: string | null
  /** Día en que se vio (AAAA-MM-DD). */
  date?: string
}) {
  const web = webAddress(href)
  return (
    <span className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs">
      {web ? (
        <a
          href={web.href}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex max-w-full min-w-0 items-center gap-1 underline underline-offset-4 focus-visible:rounded-sm focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span className="truncate">
            {name}
            {name !== web.host && <span className="text-muted-foreground"> ({web.host})</span>}
          </span>
          <ExternalLinkIcon aria-hidden className="size-3 shrink-0" />
          <span className="sr-only">, se abre en otra pestaña</span>
        </a>
      ) : (
        <span>{name}</span>
      )}
      {date && (
        <time dateTime={date} className="text-muted-foreground">
          {formatDay(date)}
        </time>
      )}
    </span>
  )
}
