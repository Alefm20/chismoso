"use client"
// Cómo se lee una web: la versión que espera aprobación con su muestra, la que está en uso y las
// anteriores. Nada se lee hasta que una persona aprueba viendo la muestra.
import { useState } from "react"
import Link from "next/link"
import { BookOpenTextIcon, BotIcon, CheckIcon, FlaskConicalIcon, HistoryIcon, Loader2Icon, LockIcon } from "lucide-react"
import { toast } from "sonner"
import { CUBA, plural } from "@/components/app/market/market-utils"
import { SelectField } from "@/components/ds/forms/fields"
import { Can, usePermissions } from "@/components/ds/permissions/permissions"
import { InfoCard } from "@/components/ds/screens/detail-screen"
import { FormDialog, text } from "@/components/ds/screens/form-dialog"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { EmptyState } from "@/components/ui/empty-state"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useApiQuery } from "@/hooks/use-api-query"
import { useReloadWhile } from "@/hooks/use-reload-while"
import { errorMessage, unwrapAction } from "@/lib/api/api-errors"
import type { ReadingChannel, RecipeVersion } from "@/lib/api/recipe-types"
import { formatZonedDateTime } from "@/lib/date"
import { approveVersion, getReading, getVersionRecipe, restoreVersion, testVersion } from "@/server-actions/recipes"
import { useReadingAssistant } from "./ask-assistant"
import { HOUR_OPTIONS, hourText } from "./collection-labels"
import { RecipeSample } from "./recipe-sample"
import { approvalBlocks, compareSamples, isBlockedSite, pendingVersion } from "./recipe-utils"
import { RecipeView } from "./recipe-view"

export const DEFAULT_HOUR = 6
const day = (iso: string) => formatZonedDateTime(iso, CUBA)
const STATUS_LABEL: Record<RecipeVersion["status"], string> = { BORRADOR: "Borrador", PROPUESTA: "Espera aprobación", APROBADA: "Aprobada", RETIRADA: "Retirada" }

/** Quien no puede aprobar no ve el botón: ve a quién pedírselo. */
function WhoApproves() {
  return (
    <p className="flex items-start gap-2 text-sm text-muted-foreground">
      <LockIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
      Tu rol no puede aprobarla. Pídeselo a alguien con el rol Dueño, o con otro rol que tenga el permiso «Aprobar y activar estrategias».
    </p>
  )
}

/** Lo que cambia respecto a la versión en uso, con los productos que salen en las dos muestras. */
function Comparison({ active, next }: { active: RecipeVersion; next: RecipeVersion }) {
  const [a, b] = [active.lastTest, next.lastTest]
  if (!a || !b) return null
  const { common, changes } = compareSamples(a.sample, b.sample)
  const rows = [
    { label: "Productos leídos", before: String(a.found), after: String(b.found) },
    { label: "Con precio y moneda", before: String(a.withPrice), after: String(b.withPrice) },
    { label: "Con algún fallo", before: String(a.withErrors), after: String(b.withErrors) },
    ...changes.map((c) => ({ label: c.title, before: c.before, after: c.after })),
  ]
  return (
    <section aria-label="Comparación con la versión en uso" className="flex flex-col gap-2 text-sm">
      <h4 className="font-medium">Qué cambia respecto a la versión en uso</h4>
      <Table density="compact" containerClassName="max-h-72 overflow-auto rounded-lg border">
        <TableHeader>
          <TableRow>
            <TableHead>
              <span className="sr-only">Dato</span>
            </TableHead>
            <TableHead align="end">Versión {active.version}, en uso</TableHead>
            <TableHead align="end">Versión {next.version}, nueva</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r, n) => (
            <TableRow key={n}>
              <TableCell className="whitespace-normal wrap-anywhere">{r.label}</TableCell>
              <TableCell align="end" className="tabular-nums">{r.before}</TableCell>
              <TableCell align="end" className="tabular-nums">{r.after}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <p className="text-xs text-muted-foreground">
        La prueba de la versión en uso es del {day(a.createdAt)}.{" "}
        {common === 0 ? "Las dos muestras no tienen productos en común." : changes.length === 0 ? `${plural(common, "producto coincide", "productos coinciden")} y ninguno cambia de precio.` : "Un precio distinto puede ser un cambio de la tienda o un fallo de lectura: compruébalo en su enlace."}
      </p>
    </section>
  )
}

/** Cómo se leería con esta versión. Se pide al abrirlo: la lista no trae la receta. */
function HowItReads({ version: v, channel }: { version: RecipeVersion; channel: ReadingChannel }) {
  const [json, setJson] = useState<{ value: unknown } | null>(null)
  const [loading, setLoading] = useState(false)
  async function toggle() {
    if (json) return setJson(null)
    setLoading(true)
    try {
      setJson({ value: unwrapAction(await getVersionRecipe(v.id)).json })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }
  return (
    <div className="flex flex-col gap-3">
      <Button variant="outline" size="sm" className="w-fit" aria-expanded={json !== null} disabled={loading} onClick={() => void toggle()}>
        <BookOpenTextIcon aria-hidden />
        {loading ? "Abriendo…" : json ? "Ocultar cómo la leería" : "Ver cómo la leería"}
      </Button>
      {json && <RecipeView json={json.value} dailyHour={channel.dailyHour} />}
    </div>
  )
}

function TestButton({ version: v, onDone }: { version: RecipeVersion; onDone: () => Promise<void> }) {
  const [asking, setAsking] = useState(false)
  async function run() {
    setAsking(true)
    try {
      unwrapAction(await testVersion(v.id))
      await onDone()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setAsking(false)
    }
  }
  return (
    <Button variant="outline" disabled={asking} onClick={() => void run()}>
      <FlaskConicalIcon aria-hidden />
      {asking ? "Pidiendo la prueba…" : v.lastTest ? "Probar otra vez" : "Probar"}
    </Button>
  )
}

function Approve({ version: v, channel, onDone }: { version: RecipeVersion; channel: ReadingChannel; onDone: () => Promise<void> }) {
  const test = v.lastTest
  if (!test) return null
  return (
    <FormDialog
      title={`¿Aprobar la lectura de ${channel.name}?`}
      description="A partir de ahora Chismoso leerá esta web cada día y guardará sus precios. Se puede pausar cuando quieras."
      submitLabel="Aprobar"
      successMessage="Lectura aprobada"
      trigger={
        <Button>
          <CheckIcon aria-hidden />
          Aprobar
        </Button>
      }
      onSubmit={async (form) => {
        unwrapAction(await approveVersion(v.id, test.id, Number(text(form, "dailyHour"))))
        await onDone()
      }}
    >
      {(errors) => <SelectField id="approve-hour" name="dailyHour" label="Hora de la lectura diaria (Cuba)" options={HOUR_OPTIONS} defaultValue={String(channel.dailyHour ?? DEFAULT_HOUR)} error={errors.dailyHour} />}
    </FormDialog>
  )
}

function Pending({ version: v, active, channel, onDone }: { version: RecipeVersion; active: RecipeVersion | undefined; channel: ReadingChannel; onDone: () => Promise<void> }) {
  const { can } = usePermissions()
  const test = v.lastTest
  const blockedSite = isBlockedSite(test)
  const blocks = approvalBlocks(test)
  const stale = blocks.length === 0 && !v.canApprove
  return (
    <InfoCard
      title={active ? `Versión ${v.version}: cambio propuesto` : `Versión ${v.version}: lista para revisar`}
      description={active ? `Mientras no se apruebe, se sigue leyendo con la versión ${active.version}.` : "Mira la muestra. No se lee ni se guarda ningún precio hasta que una persona la apruebe."}
    >
      {v.reason && <p className="text-sm wrap-anywhere">Motivo: {v.reason}</p>}
      {v.testing && (
        <p role="status" className="flex items-center gap-2 text-sm">
          <Loader2Icon aria-hidden className="size-4 animate-spin" />
          {v.testing === "EN_COLA" ? "La prueba está en cola." : "Leyendo unos cuantos productos para la muestra."} Suele tardar menos de dos minutos.
        </p>
      )}
      {!v.testing && v.testError && (
        <p role="alert" className="text-sm text-destructive">
          La última prueba no llegó a hacerse: {v.testError}
        </p>
      )}
      {test && <RecipeSample test={test} />}
      {test && active && <Comparison active={active} next={v} />}
      <HowItReads version={v} channel={channel} />
      {!v.testing && blockedSite && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          Esta web no permite la lectura automática o la bloquea. Chismoso lo respeta y no la lee: puedes anotar sus precios a mano en Ofertas.
        </p>
      )}
      {!v.testing && !blockedSite && blocks.length > 0 && (
        <div role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <p className="font-medium">Todavía no se puede aprobar</p>
          <ul className="list-disc pl-5">
            {blocks.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </div>
      )}
      {!v.testing && stale && <p className="text-sm text-muted-foreground">Esta prueba ya no vale para aprobar, porque es antigua o hay algo más nuevo. Pruébala otra vez.</p>}
      {!v.testing && (
        <div className="flex flex-wrap items-center gap-2">
          {blocks.length === 0 && v.canApprove && can("estrategias.aprobar") && <Approve version={v} channel={channel} onDone={onDone} />}
          {!blockedSite && can("canales.gestionar") && <TestButton version={v} onDone={onDone} />}
          {!blockedSite && blocks.length > 0 && test && <AskButton channel={channel} repair={v.version} label="Pedir al asistente que la corrija" />}
        </div>
      )}
      {blocks.length === 0 && !can("estrategias.aprobar") && <WhoApproves />}
    </InfoCard>
  )
}

function AskButton({ channel, repair, label }: { channel: ReadingChannel; repair?: number; label: string }) {
  const assistant = useReadingAssistant()
  const url = channel.baseUrl
  if (!assistant.allowed || assistant.running || !url) return null
  return (
    <Button variant="outline" onClick={() => void assistant.ask({ channelId: channel.id, url, repair })}>
      <BotIcon aria-hidden />
      {label}
    </Button>
  )
}

/** Lo que hace el asistente mientras tanto, con la puerta a su conversación. */
function AssistantStatus() {
  const { running, error, open, allowed } = useReadingAssistant()
  if (!allowed || (!running && !error)) return null
  return (
    <div role={running ? "status" : "alert"} className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-3 text-sm">
      {running && <Loader2Icon aria-hidden className="size-4 animate-spin" />}
      <span className="min-w-0 flex-1">{running ? "El asistente está trabajando. Puedes seguir con otra cosa: la muestra aparecerá aquí." : error}</span>
      <Button variant="outline" size="sm" onClick={open}>
        Ver la conversación
      </Button>
    </div>
  )
}

function Versions({ versions, onDone }: { versions: RecipeVersion[]; onDone: () => Promise<void> }) {
  return (
    <InfoCard title="Versiones" description="Cada cambio en la forma de leer esta web. Se puede volver a una que ya se aprobó.">
      <ul aria-label="Versiones" className="flex flex-col divide-y text-sm">
        {versions.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2 font-medium">
                Versión {v.version}
                <Badge variant={v.isActive ? "default" : "outline"}>{v.isActive ? "En uso" : STATUS_LABEL[v.status]}</Badge>
              </span>
              <span className="block text-muted-foreground wrap-anywhere">
                {v.createdBy === "AGENTE" ? "La preparó el asistente" : "La preparó una persona"} el {day(v.createdAt)}
                {v.approvedAt && ` · Aprobada el ${day(v.approvedAt)}`}
                {v.reason && ` · ${v.reason}`}
              </span>
            </span>
            {v.canRestore && !v.isActive && (
              <Can permission="estrategias.aprobar">
                <FormDialog
                  title={`¿Volver a la versión ${v.version}?`}
                  description="La próxima lectura se hará con ella. La que está en uso queda guardada y se puede recuperar."
                  submitLabel="Volver a esta"
                  successMessage={`Se vuelve a usar la versión ${v.version}`}
                  trigger={
                    <Button variant="outline" size="sm" aria-label={`Volver a la versión ${v.version}`}>
                      <HistoryIcon aria-hidden />
                      Volver a esta
                    </Button>
                  }
                  onSubmit={async () => {
                    unwrapAction(await restoreVersion(v.id))
                    await onDone()
                  }}
                >
                  {() => v.lastTest && <RecipeSample test={v.lastTest} />}
                </FormDialog>
              </Can>
            )}
          </li>
        ))}
      </ul>
    </InfoCard>
  )
}

/** Todo lo de un canal: se coloca en la ficha de la competencia y en Recogida. */
export function RecipeVersions({ channelId, onChanged }: { channelId: string; onChanged?: () => void | Promise<void> }) {
  const { can } = usePermissions()
  if (!can("estrategias.ver") || !can("canales.ver")) return <NoPermission />
  return <Reading channelId={channelId} onChanged={onChanged} />
}

function Reading({ channelId, onChanged }: { channelId: string; onChanged?: () => void | Promise<void> }) {
  const query = useApiQuery(async () => unwrapAction(await getReading(channelId)), [channelId])
  const { running } = useReadingAssistant()
  const { reload } = query
  const versions = query.data?.versions ?? []
  // Se espera algo del asistente (también de otra persona) o de la prueba.
  const waiting = running || versions.length === 0 || versions.some((v) => v.testing)
  const failed = query.error !== null
  useReloadWhile(waiting && !failed, reload)

  if (query.status === 403) return <NoPermission />
  if (!query.data) {
    return query.error ? <ErrorState title="No se pudo abrir la lectura de esta web" description={query.error} onRetry={() => void reload()} retrying={query.loading} /> : <LoadingState rows={4} label="Cargando la lectura de esta web" />
  }
  const { channel } = query.data
  const active = versions.find((v) => v.isActive)
  const pending = pendingVersion(versions)
  const done = async () => void (await Promise.all([reload(), onChanged?.()]))
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm">
        {active ? (
          <span>{channel.status === "PAUSADO" ? "En pausa." : channel.dailyHour === null ? "Sin hora de lectura diaria." : `Se lee cada día a las ${hourText(channel.dailyHour)}, hora de Cuba.`}</span>
        ) : (
          <span>Todavía no se lee: falta que una persona apruebe una muestra.</span>
        )}
      </p>
      {query.error && <ErrorState title="No se pudo actualizar" description={query.error} onRetry={() => void reload()} retrying={query.loading} />}
      <AssistantStatus />
      {channel.health === "ROTO" && !pending && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <span className="min-w-0 flex-1">
            La última lectura no funcionó. Si el fallo es de la receta, el asistente propone cómo arreglarla en{" "}
            <Link href="/agent" className="underline underline-offset-4">
              Agente
            </Link>
            .
          </span>
          {active && <AskButton channel={channel} repair={active.version} label="Pedir al asistente que la arregle" />}
        </div>
      )}
      {pending && <Pending key={pending.id} version={pending} active={active} channel={channel} onDone={done} />}
      {versions.length === 0 && !running && (
        <EmptyState
          icon={<BotIcon />}
          title="Todavía no hay ninguna muestra"
          description="El asistente mira la web, aprende a leerla y deja aquí una muestra para que alguien la apruebe."
          action={<AskButton channel={channel} label="Pedir al asistente que la prepare" />}
        />
      )}
      {versions.length > 0 && <Versions versions={versions} onDone={done} />}
    </div>
  )
}
