"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { CalendarClockIcon, CalendarPlusIcon, MapPinIcon, PhoneIcon, VideoIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Calendar, type CalendarEvent, type CalendarTone, type CalendarView, type EmptySlot } from "@/components/ui/calendar"
import { useNow } from "@/components/ui/calendar/use-calendar"
import { EmptyState } from "@/components/ui/empty-state"
import { EventPeek } from "@/components/ui/event-peek"
import { useUrlState, type UrlSchema } from "@/hooks/use-url-state"
import { isDayKey, monthGrid, todayKey, weekDays, zonedDayKey, type DayKey } from "@/lib/date"
import {
  INTERVIEW_STATUS_LABEL,
  INTERVIEW_TYPE_LABEL,
  WARNING_TEXT,
  interviewTitle,
  interviewWarnings,
  isHttpUrl,
  type Interview,
  type InterviewProposal,
  type InterviewType,
} from "@/lib/api/interview-types"
import { InterviewActions } from "./interview-actions"
import { InterviewFormDialog, type ApplicationOption } from "./interview-form-dialog"
import { InterviewTime } from "./interview-time"
import { ProposalsList } from "./proposals-list"

const DEFAULT_ZONE = "Europe/Madrid"
const VIEWS: CalendarView[] = ["week", "month", "year"]
const TONE: Record<InterviewType, CalendarTone> = { VIDEO: "info", PHONE: "success", ONSITE: "warning", OTHER: "neutral" }
const ICON: Record<InterviewType, typeof VideoIcon> = {
  VIDEO: VideoIcon,
  PHONE: PhoneIcon,
  ONSITE: MapPinIcon,
  OTHER: CalendarClockIcon,
}
const STATUS = { SCHEDULED: "active", DONE: "muted", CANCELLED: "cancelled" } as const

const LABELS = {
  eventNoun: { one: "entrevista", other: "entrevistas" },
  status: { cancelled: "cancelada", muted: "hecha" },
  gridMonth: "Mes de entrevistas",
  gridWeek: "Semana de entrevistas",
  gridYear: "Año de entrevistas",
}
const PEEK_LABELS = { previous: "Entrevista anterior", next: "Entrevista siguiente", close: "Cerrar detalle" }

export function toCalendarEvent(i: Interview): CalendarEvent {
  const Icon = ICON[i.type]
  return {
    id: i.id,
    start: i.startsAt,
    end: new Date(new Date(i.startsAt).getTime() + i.durationMin * 60_000).toISOString(),
    title: interviewTitle(i),
    subtitle: [INTERVIEW_TYPE_LABEL[i.type], i.interviewerName].filter(Boolean).join(" · "),
    tone: TONE[i.type],
    status: STATUS[i.status],
    icon: <Icon aria-hidden className="size-3" />,
  }
}

type UrlState = { view: CalendarView; date: string; event: string; panel: string; tab: string }

function periodKeys(view: CalendarView, date: DayKey): (k: string) => boolean {
  if (view === "year") return (k) => k.startsWith(date.slice(0, 4))
  const keys = new Set<string>(view === "week" ? weekDays(date) : monthGrid(date).map((d) => d.key))
  return (k) => keys.has(k)
}

export function InterviewCalendar({
  interviews,
  proposals,
  applications,
  personZone,
  now,
}: {
  interviews: Interview[]
  proposals: InterviewProposal[]
  applications: ApplicationOption[]
  personZone?: string
  // Solo para tests.
  now?: Date
}) {
  const router = useRouter()
  const zone = personZone ?? DEFAULT_ZONE
  const [today] = useState(() => todayKey(zone, now))
  const schema = useMemo<UrlSchema<UrlState>>(
    () => ({
      view: { default: "month", parse: (r) => VIEWS.find((v) => v === r) },
      date: { default: today, parse: (r) => (isDayKey(r) ? r : undefined) },
      event: { default: "", parse: (r) => r },
      panel: { default: "", parse: (r) => (r === "detected" ? r : undefined) },
      // Enlaces antiguos `?tab=detected`: equivale a panel=detected.
      tab: { default: "", parse: (r) => r },
    }),
    [today],
  )
  const [state, setState] = useUrlState<UrlState>(schema)
  const panel = state.panel || (state.tab === "detected" ? "detected" : "")
  const [slot, setSlot] = useState<{ start: string } | null>(null)
  const canCreate = applications.length > 0

  const events = useMemo(() => interviews.map(toCalendarEvent), [interviews])
  const selected = interviews.find((i) => i.id === state.event) ?? null

  // Entrevistas del periodo visible, por orden cronológico (para ↑/↓).
  const visible = useMemo(() => {
    const inPeriod = periodKeys(state.view, state.date)
    return interviews
      .filter((i) => inPeriod(zonedDayKey(i.startsAt, zone)))
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
  }, [interviews, state.view, state.date, zone])
  // Un `event` que no existe se limpia de la URL.
  const missing = Boolean(state.event) && !selected
  useEffect(() => {
    if (missing) setState({ event: "" })
  }, [missing, setState])
  const idx = selected ? visible.findIndex((i) => i.id === selected.id) : -1
  const go = useCallback((i: Interview | undefined) => i && setState({ event: i.id, panel: "", tab: "" }), [setState])

  const nowMs = useNow(now).getTime()
  const upcoming = useMemo(
    () =>
      interviews
        .filter((i) => i.status === "SCHEDULED" && new Date(i.startsAt).getTime() >= nowMs)
        .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
        .slice(0, 5),
    [interviews, nowMs],
  )

  function onEmptySlot({ day, hour }: EmptySlot) {
    if (!canCreate) return
    const h = state.view === "week" && hour !== undefined ? hour : 9
    setSlot({ start: `${day}T${String(h).padStart(2, "0")}:00` })
  }

  const newButton = (
    <Button onClick={() => setSlot({ start: "" })} disabled={!canCreate}>
      Nueva entrevista
    </Button>
  )

  const closePanel = useCallback(() => setState({ event: "", panel: "", tab: "" }), [setState])
  const peekProps = selected
    ? {
        open: true,
        onClose: closePanel,
        onPrev: idx > 0 ? () => go(visible[idx - 1]) : undefined,
        onNext: idx >= 0 && idx < visible.length - 1 ? () => go(visible[idx + 1]) : undefined,
        title: interviewTitle(selected),
        ...selectedSlots(selected, applications, zone),
      }
    : { open: false, onClose: closePanel }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          Horas en tu zona ({zone}); si la entrevista es en otra, se muestra también.
        </p>
        {newButton}
      </div>
      {!canCreate && (
        <p className="text-sm text-muted-foreground">Para crear una entrevista necesitas al menos una candidatura.</p>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <Calendar
          events={events}
          view={state.view}
          date={state.date}
          timeZone={zone}
          now={now}
          selectedId={selected?.id}
          labels={LABELS}
          onViewChange={(view) => setState(selected ? { view, date: zonedDayKey(selected.startsAt, zone) } : { view })}
          onDateChange={(date) => setState({ date })}
          onSelect={(e) => setState({ event: e.id, panel: "", tab: "" })}
          onEmptySlot={canCreate ? onEmptySlot : undefined}
        />
        <EventPeek labels={PEEK_LABELS} {...peekProps}>
          {panel === "detected" ? (
            <div className="space-y-3">
              <Button variant="ghost" size="sm" onClick={() => setState({ panel: "", tab: "" })}>
                ← Volver
              </Button>
              <ProposalsList proposals={proposals} applications={applications} personZone={personZone} />
            </div>
          ) : (
            <>
              {proposals.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
                  <span>
                    {proposals.length} {proposals.length === 1 ? "entrevista detectada" : "entrevistas detectadas"} en tu correo
                  </span>
                  <Button variant="outline" size="sm" onClick={() => setState({ panel: "detected", event: "", tab: "" })}>
                    Revisar
                  </Button>
                </div>
              )}
              {interviews.length === 0 ? (
                <EmptyState
                  icon={<CalendarPlusIcon />}
                  title="Aún no tienes entrevistas"
                  description={
                    canCreate
                      ? "Cuando programes una (o detectemos una en tu correo) aparecerá en el calendario."
                      : "Para crear una entrevista necesitas al menos una candidatura."
                  }
                  action={
                    canCreate ? (
                      newButton
                    ) : (
                      <Link href="/applications" className="inline-flex h-8 items-center rounded-lg border px-3 text-sm hover:bg-muted">
                        Ir a Candidaturas
                      </Link>
                    )
                  }
                />
              ) : (
                <section aria-label="Próximas" className="space-y-2">
                  <h3 className="text-sm font-semibold">Próximas</h3>
                  {upcoming.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No tienes entrevistas próximas.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {upcoming.map((i) => (
                        <li key={i.id}>
                          <button
                            type="button"
                            onClick={() => setState({ event: i.id, panel: "", tab: "", date: zonedDayKey(i.startsAt, zone) })}
                            className="w-full rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                          >
                            <span className="block font-medium">{interviewTitle(i)}</span>
                            <span className="block text-xs text-muted-foreground">
                              <InterviewTime iso={i.startsAt} personZone={zone} interviewZone={i.timeZone} />
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </>
          )}
        </EventPeek>
      </div>

      {slot && (
        <InterviewFormDialog
          open
          onOpenChange={(o) => !o && setSlot(null)}
          mode="create"
          applications={applications}
          personZone={personZone}
          initialStartLocal={slot.start || undefined}
          onSaved={() => router.refresh()}
        />
      )}
    </div>
  )
}

// Descarga del .ics; avisa si la entrevista cambió desde la última descarga.
function IcsAction({ interview: i }: { interview: Interview }) {
  const router = useRouter()
  const stale = i.icsDownloadedSequence !== null && i.icsSequence > i.icsDownloadedSequence
  return (
    <div className="w-full space-y-1">
      <Button
        variant="outline"
        size="sm"
        nativeButton={false}
        render={<a href={`/api/interviews/${i.id}/ics`} download />}
        onClick={() => setTimeout(() => router.refresh(), 1500)}
      >
        Añadir al calendario
      </Button>
      {stale && (
        <p role="status" className="text-xs text-amber-800 dark:text-amber-300">
          Cambió desde tu última descarga: tu calendario no se actualiza solo, vuelve a pulsar «Añadir al calendario».
        </p>
      )}
    </div>
  )
}

function selectedSlots(i: Interview, applications: ApplicationOption[], personZone?: string) {
  const warnings = i.warnings ?? interviewWarnings(i)
  const app = applications.find((a) => a.id === i.applicationId)
  return {
    header: (
      <div className="mt-1 flex flex-wrap gap-1.5">
        <Badge variant={i.status === "SCHEDULED" ? "default" : i.status === "DONE" ? "secondary" : "outline"}>
          {INTERVIEW_STATUS_LABEL[i.status]}
        </Badge>
        <Badge variant="outline">{INTERVIEW_TYPE_LABEL[i.type]}</Badge>
        {i.round && <Badge variant="outline">{i.round}</Badge>}
      </div>
    ),
    meta: (
      <>
        <InterviewTime iso={i.startsAt} personZone={personZone} interviewZone={i.timeZone} />
        <p>
          <span className="text-muted-foreground">Duración: </span>
          {i.durationMin} min
        </p>
        {i.interviewerName && (
          <p>
            <span className="text-muted-foreground">Entrevistador: </span>
            {i.interviewerName}
          </p>
        )}
        {i.meetingUrl && isHttpUrl(i.meetingUrl) && (
          <a href={i.meetingUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
            Unirse a la reunión
          </a>
        )}
        {i.address && (
          <p>
            <span className="text-muted-foreground">Dirección: </span>
            {i.address}
          </p>
        )}
        <p>
          <span className="text-muted-foreground">Candidatura: </span>
          {app?.label ?? interviewTitle(i)}
        </p>
        {i.status === "SCHEDULED" &&
          warnings.map((w) => (
            <p key={w} className="text-xs text-amber-700 dark:text-amber-400">
              {WARNING_TEXT[w]}
            </p>
          ))}
      </>
    ),
    actions: (
      <>
        <InterviewActions interview={i} applications={applications} personZone={personZone} />
        <IcsAction interview={i} />
      </>
    ),
    footer: (
      <Link href={`/interviews/${i.id}`} className="font-medium underline underline-offset-2">
        Ver detalle completo
      </Link>
    ),
  }
}
