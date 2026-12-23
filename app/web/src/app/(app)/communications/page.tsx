import { Suspense, cache } from "react"
import { api, unwrap, ApiError } from "@/lib/api/client"
import type { OutreachDraft } from "@/lib/api/communication-types"
import type {
  MailContactDetail,
  MailContactPage,
  MailMessageDetail,
  MailMessagePage,
  MailStatus,
} from "@/lib/api/mail-types"
import { Skeleton } from "@/components/ui/skeleton"
import { DraftsTable } from "@/components/app/communications/drafts-table"
import { ContactList } from "@/components/app/communications/contact-list"
import { ContactHeader } from "@/components/app/communications/contact-header"
import { GmailBanner } from "@/components/app/communications/gmail-banner"
import { MessageList } from "@/components/app/communications/message-list"
import { MessageView } from "@/components/app/communications/message-view"
import { SyncButton } from "@/components/app/communications/sync-button"
import { parseMailSearchParams, type MailSearch } from "@/components/app/communications/mail-query"
import { Reveal } from "@/components/ui/reveal"
import type { SystemSettings } from "@/lib/api/autonomy-types"
import type { QueuedSendView } from "@/lib/api/send-types"
import { SendQueuePanel } from "@/components/app/communications/send-queue-panel"
import { KillSwitchBanner } from "@/components/app/header/kill-switch-banner"

type SearchParams = Promise<Record<string, string | string[] | undefined>>

// Estados que aún requieren acción de la persona (aprobar o enviar).
const PENDING_STATUSES = new Set<OutreachDraft["status"]>(["DRAFT", "PENDING_APPROVAL", "APPROVED"])

// El controlador declara targetType/targetId como query obligatorias (le
// falta @ApiQuery({ required: false })), así que el cliente tipado exige
// pasarlas; se llama con fetch directo sin filtros, igual que en otras
// brechas de contrato ya encontradas (DEC-031: perfil/actions.ts, opportunities).
async function fetchDrafts(): Promise<OutreachDraft[]> {
  const res = await fetch(`${process.env.API_URL}/drafts`, {
    headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
  })
  if (!res.ok) throw new ApiError(res.status, res.statusText)
  return res.json() as Promise<OutreachDraft[]>
}

// Compartido por el banner y el panel en el mismo render. /mail/status no
// documenta su respuesta en OpenAPI: se tipa a mano (mail-types.ts).
const getMailStatus = cache(async (): Promise<MailStatus | null> => {
  try {
    return unwrap<MailStatus>(
      (await api.GET("/mail/status")) as { data?: MailStatus; error?: unknown; response: Response },
    )
  } catch {
    return null
  }
})

// Ajustes (límites y parada) y cola de envíos: compartidos por el aviso, el panel
// de borradores y la cola en el mismo render. Si fallan, la pantalla sigue.
const getSystemSettings = cache(async (): Promise<SystemSettings | null> => {
  try {
    return unwrap<SystemSettings>(await api.GET("/system-settings"))
  } catch {
    return null
  }
})

const getSendQueue = cache(async (): Promise<QueuedSendView[] | null> => {
  try {
    return unwrap<QueuedSendView[]>(await api.GET("/communications/queue", { params: { query: { status: "ALL" } } }))
  } catch {
    return null
  }
})

const recipientZone = (s: SystemSettings | null) => s?.sendLimits?.recipientDefaultTimezone ?? "Europe/Madrid"

async function SafetyBanner() {
  const settings = await getSystemSettings()
  return <KillSwitchBanner
      active={Boolean(settings?.killSwitch)}
      since={settings?.killSwitchAt}
      timeZone={settings?.sendLimits?.timezone}
    />
}

async function QueueSection() {
  const [queue, settings] = await Promise.all([getSendQueue(), getSystemSettings()])
  if (queue === null) {
    return (
      <p role="alert" className="text-sm text-destructive">
        No se pudo cargar la cola de envíos.
      </p>
    )
  }
  // Vacía también se pinta: mantiene el ancla #cola-de-envios de los avisos.
  return <SendQueuePanel items={queue} timeZone={recipientZone(settings)} killSwitch={Boolean(settings?.killSwitch)} />
}

function ErrorAlert({ what, err }: { what: string; err: unknown }) {
  return (
    <div
      role="alert"
      className="m-4 rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive"
    >
      No se pudo cargar {what}
      {err instanceof Error && err.message ? `: ${err.message}` : "."}
    </div>
  )
}

async function StatusBanner() {
  const status = await getMailStatus()
  if (!status) {
    return (
      <p role="alert" className="text-sm text-destructive">
        No se pudo consultar el estado de Gmail.
      </p>
    )
  }
  return <GmailBanner status={status} />
}

async function ContactsData({ search }: { search: MailSearch }) {
  let page: MailContactPage
  try {
    page = unwrap(
      await api.GET("/mail/contacts", {
        params: { query: { q: search.q, filter: search.filter } },
      }),
    )
  } catch (err) {
    return <ErrorAlert what="los contactos" err={err} />
  }
  return <ContactList initialPage={page} search={search} />
}

async function PendingDrafts({ search }: { search: MailSearch }) {
  let drafts: OutreachDraft[]
  let contact: MailContactDetail | null = null
  try {
    const [allDrafts, contactResult] = await Promise.all([
      fetchDrafts(),
      search.contact
        ? api.GET("/mail/contacts/{id}", { params: { path: { id: search.contact } } })
        : Promise.resolve(null),
    ])
    contact = contactResult ? unwrap(contactResult) : null
    drafts = allDrafts.filter(
      (d) =>
        PENDING_STATUSES.has(d.status) &&
        (!contact || d.recipientChannelId === contact.contactChannelId),
    )
  } catch (err) {
    return <ErrorAlert what="los borradores pendientes" err={err} />
  }
  const [status, queue, settings] = await Promise.all([getMailStatus(), getSendQueue(), getSystemSettings()])

  return (
    <div className="flex flex-col">
      {contact ? (
        <ContactHeader contact={contact} search={search} canSync={Boolean(status?.connected)} />
      ) : (
        <header className="flex flex-wrap items-center gap-3 border-b p-4">
          <h2 className="flex-1 text-lg font-semibold">Borradores pendientes</h2>
          <SyncButton disabled={!status?.connected} />
        </header>
      )}
      <div className="space-y-3 p-4">
        <p className="text-sm text-muted-foreground">
          Los correos solo se envían tras aprobar una versión concreta del borrador (RULE-001).
          Los borradores nuevos los crea el agente; aquí se revisan, aprueban y envían.
        </p>
        <DraftsTable
          drafts={drafts}
          queued={queue ?? []}
          timeZone={recipientZone(settings)}
          emptyMessage={
            contact
              ? contact.contactChannelId
                ? "No hay borradores pendientes para este contacto."
                : "Este contacto no está vinculado a un canal de contacto de una empresa, así que no tiene borradores."
              : "No hay borradores pendientes de aprobar o enviar."
          }
        />
      </div>
    </div>
  )
}

async function ContactPanel({ search, contactId }: { search: MailSearch; contactId: string }) {
  let contact: MailContactDetail
  let messages: MailMessagePage | null = null
  let message: MailMessageDetail | null = null
  try {
    const [contactResult, listResult, messageResult] = await Promise.all([
      api.GET("/mail/contacts/{id}", { params: { path: { id: contactId } } }),
      search.message
        ? Promise.resolve(null)
        : api.GET("/mail/contacts/{id}/messages", { params: { path: { id: contactId } } }),
      search.message
        ? api.GET("/mail/messages/{id}", { params: { path: { id: search.message } } })
        : Promise.resolve(null),
    ])
    contact = unwrap(contactResult)
    messages = listResult ? unwrap(listResult) : null
    message = messageResult ? unwrap(messageResult) : null
    // Un ?message= de otro contacto no se pinta bajo este: se vuelve a la lista.
    if (message && message.contactId !== contact.id) {
      message = null
      messages = unwrap(
        await api.GET("/mail/contacts/{id}/messages", { params: { path: { id: contactId } } }),
      )
    }
  } catch (err) {
    return <ErrorAlert what={search.message ? "el mensaje" : "el contacto"} err={err} />
  }
  const status = await getMailStatus()

  return (
    <div className="flex flex-col">
      <ContactHeader contact={contact} search={search} canSync={Boolean(status?.connected)} />
      {message ? (
        <MessageView message={message} search={search} />
      ) : messages ? (
        <MessageList contactId={contact.id} initialPage={messages} search={search} />
      ) : null}
    </div>
  )
}

async function NoContactSelected() {
  const status = await getMailStatus()
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
      <p className="text-sm text-muted-foreground">
        Selecciona un contacto para ver vuestros correos.
      </p>
      <SyncButton disabled={!status?.connected} />
    </div>
  )
}

function PanelSkeleton() {
  return (
    <div className="space-y-3 p-4" aria-busy="true" aria-label="Cargando">
      <Skeleton className="h-8 w-1/2" />
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  )
}

// Con cacheComponents, searchParams solo puede leerse dentro de <Suspense>.
async function Mailbox({ searchParams }: { searchParams: SearchParams }) {
  const search = parseMailSearchParams(await searchParams)
  const detailKey = [search.filter, search.contact, search.message].join("|")

  return (
    <div className="grid min-h-[36rem] flex-1 overflow-hidden rounded-lg border md:grid-cols-[20rem_1fr]">
      <aside
        aria-label="Contactos"
        className={`${search.contact ? "hidden md:flex" : "flex"} min-h-0 flex-col border-r p-3`}
      >
        <Suspense key={`${search.filter}|${search.q ?? ""}`} fallback={<PanelSkeleton />}>
          <ContactsData search={search} />
        </Suspense>
      </aside>
      <section
        aria-label="Detalle"
        className={`${search.contact || search.filter === "pending" ? "flex" : "hidden md:flex"} min-w-0 flex-col`}
      >
        <Suspense key={detailKey} fallback={<PanelSkeleton />}>
          {search.filter === "pending" ? (
            <PendingDrafts search={search} />
          ) : search.contact ? (
            <ContactPanel search={search} contactId={search.contact} />
          ) : (
            <NoContactSelected />
          )}
        </Suspense>
      </section>
    </div>
  )
}

export default function CommunicationsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <div className="flex flex-1 flex-col gap-4">
      <Reveal>
        <h1 className="text-2xl font-bold">Comunicaciones</h1>
        <p className="text-sm text-muted-foreground">
          Correos con tus contactos, borradores pendientes de aprobar y enviar, y la cola de envíos.
        </p>
      </Reveal>

      <Reveal delay={0.06}>
        <Suspense fallback={<Skeleton className="h-14 w-full" />}>
          <StatusBanner />
        </Suspense>
      </Reveal>

      <Reveal delay={0.09}>
        <Suspense fallback={null}>
          <SafetyBanner />
        </Suspense>
      </Reveal>

      <Reveal delay={0.1}>
        <Suspense fallback={<Skeleton className="h-24 w-full" />}>
          <QueueSection />
        </Suspense>
      </Reveal>

      {/* flex-1 en el wrapper: el buzón ocupa el alto restante */}
      <Reveal delay={0.12} className="flex flex-1 flex-col">
        <Suspense fallback={<Skeleton className="min-h-[36rem] w-full flex-1" />}>
          <Mailbox searchParams={searchParams} />
        </Suspense>
      </Reveal>
    </div>
  )
}
