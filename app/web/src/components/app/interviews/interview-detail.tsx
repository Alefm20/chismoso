"use client"

import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  INTERVIEW_STATUS_LABEL,
  INTERVIEW_TYPE_LABEL,
  WARNING_TEXT,
  interviewTitle,
  isHttpUrl,
  interviewWarnings,
  type Interview,
  type InterviewPrep,
  type PrepBlock,
  type ThankYouChannel,
} from "@/lib/api/interview-types"
import { formatDateTime } from "@/lib/api/send-types"
import { prepareThankYou, updateInterview } from "@/server-actions/interviews"
import { InterviewActions } from "./interview-actions"
import type { ApplicationOption } from "./interview-form-dialog"
import { InterviewTime } from "./interview-time"

function Value({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === "") return <span className="text-muted-foreground">—</span>
  if (typeof value === "object") {
    return <pre className="max-h-64 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap">{JSON.stringify(value, null, 2)}</pre>
  }
  return <span className="break-words whitespace-pre-wrap">{String(value)}</span>
}

// Cada bloque muestra de dónde sale (AC7: solo hechos con procedencia).
function PrepCard({ title, block, children }: { title: string; block: PrepBlock<unknown> | null; children: (data: never) => React.ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">{title}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {block ? (
          <>
            <p className="text-xs text-muted-foreground">Procedencia: {block.source}</p>
            {children(block.data as never)}
          </>
        ) : (
          <p className="text-muted-foreground">Sin datos guardados.</p>
        )}
      </CardContent>
    </Card>
  )
}

function Fields({ data }: { data: Record<string, unknown> }) {
  return (
    <dl className="grid gap-x-4 gap-y-1 sm:grid-cols-[10rem_1fr]">
      {Object.entries(data).map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-xs text-muted-foreground">{k}</dt>
          <dd>
            <Value value={v} />
          </dd>
        </div>
      ))}
    </dl>
  )
}

function ThankYou({ interview }: { interview: Interview }) {
  const [pending, startTransition] = useTransition()
  const [channels, setChannels] = useState<ThankYouChannel[] | null>(null)
  const [channelId, setChannelId] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState(false)

  function run(recipientChannelId?: string) {
    setError(null)
    startTransition(async () => {
      const res = await prepareThankYou(interview.id, recipientChannelId)
      if (res.channels) {
        setChannels(res.channels)
        if (res.channels.length === 0) setError("La empresa no tiene canales de contacto conocidos; no se crean canales nuevos desde aquí.")
        return
      }
      if (res.error || !res.data) {
        setError(res.error ?? "Respuesta vacía")
        return
      }
      setChannels(null)
      setCreated(true)
      toast.success("Borrador de agradecimiento creado")
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Seguimiento</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          Crea un borrador de agradecimiento con una plantilla fija. Nunca se envía solo: pasa por tu aprobación en Comunicaciones.
        </p>
        {created ? (
          <p role="status">
            Borrador creado.{" "}
            <Link href="/communications" className="font-medium text-primary underline-offset-2 hover:underline">
              Ver el borrador en Comunicaciones
            </Link>
          </p>
        ) : channels && channels.length > 0 ? (
          <div className="space-y-2">
            <Label htmlFor="thank-you-channel">¿A quién va el agradecimiento?</Label>
            <select
              id="thank-you-channel"
              className="h-8 w-full rounded-md border border-input bg-transparent px-2 text-sm"
              value={channelId}
              onChange={(e) => setChannelId(e.target.value)}
            >
              <option value="">Elige un canal…</option>
              {channels.map((c) => (
                <option key={c.id} value={c.id}>
                  {[c.personName, c.role, c.value].filter(Boolean).join(" · ")}
                </option>
              ))}
            </select>
            <Button size="sm" disabled={pending || !channelId} onClick={() => run(channelId)}>
              {pending ? "Creando…" : "Crear borrador con este canal"}
            </Button>
          </div>
        ) : (
          <Button size="sm" disabled={pending} onClick={() => run()}>
            {pending ? "Creando…" : "Preparar agradecimiento"}
          </Button>
        )}
        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
      </CardContent>
    </Card>
  )
}

function PrepNotes({ interview }: { interview: Interview }) {
  const router = useRouter()
  const [value, setValue] = useState(interview.prepNotes ?? "")
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()
  const tooLong = value.trim().length > 10000

  function save() {
    if (tooLong) return
    setError(null)
    startTransition(async () => {
      const res = await updateInterview(interview.id, { prepNotes: value.trim() || null })
      if (res.error) {
        setError(res.error)
        return
      }
      toast.success("Notas de preparación guardadas")
      router.refresh()
    })
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">Mis notas de preparación</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <Label htmlFor="prep-notes">Notas propias (solo las ves tú)</Label>
        <Textarea
          id="prep-notes"
          rows={5}
          value={value}
          aria-invalid={tooLong || error ? true : undefined}
          aria-describedby={tooLong || error ? "prep-notes-err" : undefined}
          onChange={(e) => setValue(e.target.value)}
        />
        {(tooLong || error) && (
          <p id="prep-notes-err" role="alert" className="text-xs text-destructive">
            {tooLong ? "Máximo 10000 caracteres" : error}
          </p>
        )}
        <Button size="sm" onClick={save} disabled={pending || tooLong}>
          {pending ? "Guardando…" : "Guardar notas"}
        </Button>
      </CardContent>
    </Card>
  )
}

export function InterviewDetail({
  interview: i,
  prep,
  prepError,
  applications,
  personZone,
}: {
  interview: Interview
  prep: InterviewPrep | null
  prepError?: string | null
  applications: ApplicationOption[]
  personZone?: string
}) {
  const router = useRouter()
  const warnings = i.warnings ?? interviewWarnings(i)
  // AC4: el calendario del dispositivo no se entera de las ediciones.
  const stale = i.icsDownloadedSequence !== null && i.icsSequence > i.icsDownloadedSequence

  return (
    <div className="space-y-4">
      <Link href="/interviews" className="text-sm text-muted-foreground underline-offset-2 hover:underline">
        ← Volver a Entrevistas
      </Link>

      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-lg">{interviewTitle(i)}</CardTitle>
            <Badge variant={i.status === "SCHEDULED" ? "default" : "secondary"}>{INTERVIEW_STATUS_LABEL[i.status]}</Badge>
            <Badge variant="outline">{INTERVIEW_TYPE_LABEL[i.type]}</Badge>
            {i.round && <Badge variant="outline">{i.round}</Badge>}
          </div>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>
            <InterviewTime iso={i.startsAt} personZone={personZone} interviewZone={i.timeZone} />
            <span className="text-muted-foreground"> · {i.durationMin} min</span>
          </p>
          {i.meetingUrl && (
            <p className="break-all">
              Enlace:{" "}
              {isHttpUrl(i.meetingUrl) ? (
                <a href={i.meetingUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline-offset-2 hover:underline">
                  {i.meetingUrl}
                </a>
              ) : (
                i.meetingUrl
              )}
            </p>
          )}
          {i.address && <p>Dirección: {i.address}</p>}
          {(i.interviewerName || i.interviewerRole || i.interviewerEmail) && (
            <p>Con: {[i.interviewerName, i.interviewerRole, i.interviewerEmail].filter(Boolean).join(" · ")}</p>
          )}
          {i.notes && <p className="whitespace-pre-wrap text-muted-foreground">Notas: {i.notes}</p>}
          {i.status === "SCHEDULED" &&
            warnings.map((w) => (
              <p key={w} role="status" className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                {WARNING_TEXT[w]}
              </p>
            ))}

          <div className="flex flex-wrap items-center gap-2">
            <InterviewActions interview={i} applications={applications} personZone={personZone} />
            <Button
              variant="outline"
              size="sm"
              nativeButton={false}
              render={<a href={`/api/interviews/${i.id}/ics`} download />}
              onClick={() => setTimeout(() => router.refresh(), 1500)}
            >
              Añadir al calendario
            </Button>
          </div>
          {stale && (
            <p role="status" className="text-xs text-amber-800 dark:text-amber-300">
              Cambió desde tu última descarga: tu calendario no se actualiza solo, vuelve a pulsar «Añadir al calendario».
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Creada el {formatDateTime(i.createdAt, personZone)}. El archivo .ics es solo una copia; FindWork nunca responde a la empresa por ti.
          </p>
        </CardContent>
      </Card>

      {i.status === "DONE" && <ThankYou interview={i} />}

      <h2 className="text-base font-semibold">Ficha de preparación</h2>
      <p className="text-sm text-muted-foreground">Solo datos ya guardados, cada bloque con su procedencia. Nada generado.</p>
      {prepError || !prep ? (
        <p role="alert" className="text-sm text-destructive">
          No se pudo cargar la ficha: {prepError ?? "respuesta vacía"}
        </p>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          <PrepCard title="Empresa" block={prep.company}>
            {(d: Record<string, unknown>) => <Fields data={d} />}
          </PrepCard>
          <PrepCard title="Investigación de la empresa" block={prep.enrichment}>
            {(d: { finishedAt: string | null; result: unknown }) => (
              <>
                <p className="text-xs text-muted-foreground">Terminada: {d.finishedAt ? formatDateTime(d.finishedAt, personZone) : "—"}</p>
                <Value value={d.result} />
              </>
            )}
          </PrepCard>
          <PrepCard title="Oferta" block={prep.job}>
            {(d: Record<string, unknown>) => <Fields data={d} />}
          </PrepCard>
          <PrepCard title="Candidatura" block={prep.application}>
            {(d: Record<string, unknown>) => <Fields data={d} />}
          </PrepCard>
          <PrepCard title="CV enviado" block={prep.sentResume ?? null}>
            {(d: NonNullable<NonNullable<InterviewPrep["sentResume"]>["data"]>) => (
              <>
                <p>
                  {d.filename ?? "CV"} · v{d.version} · enviado {formatDateTime(d.sentAt, personZone)}
                </p>
                <p className="font-mono text-xs text-muted-foreground">sha256 {d.sha256.slice(0, 12)}…</p>
                <div className="flex flex-wrap gap-3 text-sm">
                  <a href={d.downloadPath} download className="underline-offset-4 hover:underline">
                    Descargar el CV enviado
                  </a>
                  <Link href={d.applicationPath} className="underline-offset-4 hover:underline">
                    Ver la candidatura
                  </Link>
                </div>
              </>
            )}
          </PrepCard>
          <PrepCard title="CV" block={prep.resume}>
            {(d: Record<string, unknown>) => <Fields data={d} />}
          </PrepCard>
          <PrepCard title="Hilo de correos" block={prep.mailThread}>
            {(d: { subject: string | null; sentAt: string; direction: string }[]) =>
              d.length === 0 ? (
                <p className="text-muted-foreground">Sin correos con esta empresa.</p>
              ) : (
                <ul className="space-y-1">
                  {d.map((m, idx) => (
                    <li key={idx}>
                      <span className="text-xs text-muted-foreground">
                        {formatDateTime(m.sentAt, personZone)} · {m.direction === "INBOUND" ? "recibido" : "enviado"}
                      </span>{" "}
                      {m.subject || "(sin asunto)"}
                    </li>
                  ))}
                </ul>
              )
            }
          </PrepCard>
        </div>
      )}
      <PrepNotes interview={i} />
    </div>
  )
}
