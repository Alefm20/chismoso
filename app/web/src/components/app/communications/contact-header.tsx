import Link from "next/link"
import { ArrowLeft, PenSquare } from "lucide-react"
import { buttonVariants } from "@/components/ui/button"
import type { MailContactDetail } from "@/lib/api/mail-types"
import { mailHref, type MailSearch } from "./mail-query"
import { SyncButton } from "./sync-button"

// "Redactar" no envía nada (RULE-001): la web no tiene flujo de creación de
// borradores (POST /drafts exige objetivo y canal), así que lleva a la vista
// de pendientes de este contacto, donde se revisan/aprueban/envían.
export function ContactHeader({
  contact,
  search,
  canSync,
}: {
  contact: MailContactDetail
  search: MailSearch
  canSync: boolean
}) {
  const company = contact.company?.name ?? contact.companyName
  const person = [contact.personName, contact.role].filter(Boolean).join(" · ")
  return (
    <header className="flex flex-wrap items-start gap-3 border-b p-4">
      <Link
        href={mailHref(search, { contact: undefined, message: undefined })}
        className={buttonVariants({ variant: "ghost", size: "icon-sm", className: "md:hidden" })}
        aria-label="Volver a los contactos"
      >
        <ArrowLeft aria-hidden />
      </Link>
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-lg font-semibold">{company ?? contact.email}</h2>
        <p className="truncate text-sm text-muted-foreground">
          {contact.email}
          {person ? ` · ${person}` : ""}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SyncButton disabled={!canSync} />
        <Link
          href={mailHref(search, { filter: "pending", message: undefined })}
          className={buttonVariants({ size: "sm" })}
        >
          <PenSquare aria-hidden /> Redactar
        </Link>
      </div>
    </header>
  )
}
