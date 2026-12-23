"use client"
// Ficha de una competencia: lo que ofrece, sus datos, sus contactos cifrados, cómo se lee su web
// y qué ha cambiado.
import { useState } from "react"
import { useParams, useSearchParams } from "next/navigation"
import { ArchiveIcon, ArchiveRestoreIcon, PencilIcon, PlusIcon, RadarIcon } from "lucide-react"
import { toast } from "sonner"
import { ACTION_LABEL, changesOf } from "@/components/app/access/audit-labels"
import { AddCompetitorFlow } from "@/components/app/collection/add-competitor-flow"
import { RecipeVersions } from "@/components/app/collection/recipe-versions"
import { SourceLink, webAddress } from "@/components/ds/market/source-link"
import { Can, usePermissions } from "@/components/ds/permissions/permissions"
import { BackLink, DetailScreen, InfoCard } from "@/components/ds/screens/detail-screen"
import { FormDialog } from "@/components/ds/screens/form-dialog"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { useApiQuery } from "@/hooks/use-api-query"
import { errorMessage, unwrapAction } from "@/lib/api/api-errors"
import type { CompetitorDetail as Detail } from "@/lib/api/market-types"
import { formatZonedDateTime } from "@/lib/date"
import { archiveCompetitor, archiveContact, getCompetitor, readContacts, updateCompetitor } from "@/server-actions/market"
import { CompetitorDialog, ContactDialog } from "./competitor-dialog"
import { HealthBadge, READING_TAB } from "./competitors-screen"
import { PrivateData } from "./market-parts"
import { CUBA, plural } from "./market-utils"
import { CompetitorOffers } from "./offers-screen"

const BACK = { href: "/competitors", label: "Competencias" }
type Props = { competitor: Detail; onChange: () => Promise<void> }

function Actions({ competitor: c, onChange }: Props) {
  const [recovering, setRecovering] = useState(false)

  async function recover() {
    setRecovering(true)
    try {
      unwrapAction(await updateCompetitor(c.id, { archived: false }))
      toast.success("Competencia recuperada")
      await onChange()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setRecovering(false)
    }
  }

  if (c.archivedAt) {
    return (
      <Button variant="outline" disabled={recovering} onClick={() => void recover()}>
        <ArchiveRestoreIcon aria-hidden />
        {recovering ? "Recuperando…" : "Recuperar"}
      </Button>
    )
  }
  return (
    <>
      <CompetitorDialog
        competitor={c}
        onSaved={onChange}
        trigger={
          <Button variant="outline">
            <PencilIcon aria-hidden />
            Editar
          </Button>
        }
      />
      <FormDialog
        title={`¿Archivar ${c.name}?`}
        description="Dejará de salir en la lista. Sus ofertas y sus precios se conservan. Para recuperarla, búscala entre las archivadas."
        submitLabel="Archivar"
        successMessage="Competencia archivada"
        destructive
        trigger={
          <Button variant="outline">
            <ArchiveIcon aria-hidden />
            Archivar
          </Button>
        }
        onSubmit={async () => {
          unwrapAction(await archiveCompetitor(c.id))
          await onChange()
        }}
      />
    </>
  )
}

function Contacts({ competitor: c, onChange }: Props) {
  const canEdit = usePermissions().can("competidores.editar") && !c.archivedAt
  return (
    <InfoCard title="Contactos" description={c.contactCount ? `${plural(c.contactCount, "contacto guardado", "contactos guardados")}.` : "Todavía no hay ninguno."}>
      {c.contactCount > 0 && (
        <PrivateData label="Ver contactos" load={() => readContacts(c.id)}>
          {(contacts, reload) => (
            <ul aria-label="Contactos" className="flex w-full flex-col divide-y">
              {contacts.map((k) => {
                const name = k.name ?? k.phone ?? k.email ?? "sin nombre"
                const refresh = async () => void (await Promise.all([reload(), onChange()]))
                return (
                  <li key={k.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="min-w-0">
                      <span className="block font-medium">{k.name ?? "Sin nombre"}</span>
                      {k.phone && <span className="block tabular-nums">{k.phone}</span>}
                      {k.email && <span className="block wrap-anywhere">{k.email}</span>}
                    </span>
                    {canEdit && (
                      <span className="flex gap-2">
                        <ContactDialog
                          competitorId={c.id}
                          contact={k}
                          onSaved={refresh}
                          trigger={
                            <Button variant="outline" size="sm" aria-label={`Editar el contacto ${name}`}>
                              <PencilIcon aria-hidden />
                              Editar
                            </Button>
                          }
                        />
                        <FormDialog
                          title={`¿Archivar el contacto ${name}?`}
                          description="Dejará de verse y no se puede recuperar desde aquí."
                          submitLabel="Archivar"
                          successMessage="Contacto archivado"
                          destructive
                          trigger={
                            <Button variant="outline" size="sm" aria-label={`Archivar el contacto ${name}`}>
                              <ArchiveIcon aria-hidden />
                              Archivar
                            </Button>
                          }
                          onSubmit={async () => {
                            unwrapAction(await archiveContact(c.id, k.id))
                            await refresh()
                          }}
                        />
                      </span>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </PrivateData>
      )}
      {canEdit && (
        <ContactDialog
          competitorId={c.id}
          onSaved={onChange}
          trigger={
            <Button variant="outline" size="sm" className="w-fit">
              <PlusIcon aria-hidden />
              Añadir contacto
            </Button>
          }
        />
      )}
    </InfoCard>
  )
}

/** Los canales que se leen solos: cómo van, su muestra y sus versiones. */
function Reading({ competitor: c, onChange }: Props) {
  const { can } = usePermissions()
  const add = !c.archivedAt && (
    <AddCompetitorFlow
      competitor={c}
      onAdded={onChange}
      trigger={
        <Button variant="outline">
          <PlusIcon aria-hidden />
          {c.sources.length ? "Leer otra web suya" : "Leer su web cada día"}
        </Button>
      }
    />
  )
  if (c.sources.length === 0) return <EmptyState icon={<RadarIcon />} title="Todavía no se lee sola" description="Sus ofertas son las que se anotan a mano." action={add || undefined} />
  return (
    <div className="flex flex-col gap-6">
      {c.sources.map((s) => (
        <section key={s.id} aria-label={`Lectura de ${s.name}`} className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <SourceLink name={s.name} href={s.baseUrl} />
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">{s.lastReadAt ? `Última lectura: ${formatZonedDateTime(s.lastReadAt, CUBA)}` : "Sin lecturas"}</span>
              <HealthBadge health={s.health} />
            </span>
          </div>
          {["COMPETIDOR", "COMPRAVENTA"].includes(s.type) && can("estrategias.ver") && can("canales.ver") && <RecipeVersions channelId={s.id} onChanged={onChange} />}
        </section>
      ))}
      {add && <div>{add}</div>}
    </div>
  )
}

function Data({ competitor: c, onChange }: Props) {
  const text = (items: string[]) => items.join(", ") || undefined
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <InfoCard
        title="Datos"
        items={[
          { label: "Provincia", value: c.province ?? undefined },
          { label: "Web", value: c.website ? <SourceLink name={webAddress(c.website)?.host ?? c.website} href={c.website} /> : undefined },
          { label: "Dónde vende", value: text(c.channels) },
          { label: "Qué vende", value: text(c.categories) },
          { label: "Marcas", value: text(c.brands) },
          { label: "Pago", value: c.payment ?? undefined },
          { label: "Entrega", value: c.delivery ?? undefined },
          { label: "Garantía", value: c.warranty ?? undefined },
        ]}
      />
      <Contacts competitor={c} onChange={onChange} />
    </div>
  )
}

/** Lo que cambia la persona; el resto (contadores, salud) lo mueve el sistema. */
const EDITABLE = ["name", "website", "province", "channels", "categories", "brands", "payment", "delivery", "warranty"]

function Changes({ history }: { history: Detail["history"] }) {
  return (
    <InfoCard title="Cambios" description="Los 50 últimos.">
      {history.length === 0 ? (
        <p className="text-sm text-muted-foreground">Todavía no hay cambios anotados.</p>
      ) : (
        <ol aria-label="Cambios" className="flex flex-col divide-y text-sm">
          {history.map((h, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-x-4 gap-y-1 py-2">
              <span className="min-w-0">
                <span className="font-medium">{ACTION_LABEL[h.action] ?? h.action}</span>
                {h.before !== null &&
                  changesOf(h.before, h.after)
                    .filter((x) => EDITABLE.includes(x.key))
                    .map((x) => (
                      <span key={x.key} className="block text-muted-foreground wrap-anywhere">
                        {x.label}: {x.before} → {x.after}
                      </span>
                    ))}
              </span>
              <time dateTime={h.at} className="text-muted-foreground tabular-nums">
                {formatZonedDateTime(h.at, CUBA)}
              </time>
            </li>
          ))}
        </ol>
      )}
    </InfoCard>
  )
}

export function CompetitorDetail() {
  const { id } = useParams<{ id: string }>()
  const tab = useSearchParams().get("tab")
  const { can } = usePermissions()
  const query = useApiQuery(async () => unwrapAction(await getCompetitor(id)), [id])
  if (query.status === 403) return <NoPermission />
  if (query.error || !query.data) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink {...BACK} />
        {query.error ? <ErrorState title="No se pudo abrir la competencia" description={query.error} onRetry={() => void query.reload()} retrying={query.loading} /> : <LoadingState rows={5} label="Cargando la competencia" />}
      </div>
    )
  }
  const c = query.data
  return (
    <DetailScreen
      backHref={BACK.href}
      backLabel={BACK.label}
      title={c.name}
      description={
        <span className="inline-flex flex-wrap items-center gap-2">
          {plural(c.offerCount, "oferta", "ofertas")}
          {c.archivedAt && <Badge variant="outline">Archivada</Badge>}
        </span>
      }
      actions={
        <Can permission="competidores.editar">
          <Actions competitor={c} onChange={query.reload} />
        </Can>
      }
      defaultTab={tab}
      tabs={[
        ...(can("ofertas.ver") ? [{ id: "offers", label: "Ofertas", content: <CompetitorOffers id={c.id} name={c.name} archived={c.archivedAt !== null} /> }] : []),
        { id: READING_TAB, label: "Lectura de su web", content: <Reading competitor={c} onChange={query.reload} /> },
        { id: "data", label: "Datos", content: <Data competitor={c} onChange={query.reload} /> },
        { id: "changes", label: "Cambios", content: <Changes history={c.history} /> },
      ]}
    />
  )
}
