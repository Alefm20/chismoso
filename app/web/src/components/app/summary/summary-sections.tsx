import Link from "next/link"
import { ArrowRight, CheckCircle2 } from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import type { Summary } from "@/lib/api/summary-types"
import { cn } from "cn"
import { actorLabel, attentionConfig, describeActivity, relativeTime } from "./summary-format"

const SEVERITY_STYLE = {
  error: "border-destructive/40 bg-destructive/5",
  warning: "border-amber-500/40 bg-amber-500/5",
  info: "border-border bg-muted/40",
} as const

export function AttentionPanel({ attention }: { attention: Summary["attention"] }) {
  return (
    <section aria-labelledby="attention-title" className="space-y-2">
      <h2 id="attention-title" className="text-sm font-medium text-muted-foreground">
        Necesita tu atención
      </h2>
      {attention.length === 0 ? (
        <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 p-3 text-sm">
          <CheckCircle2 className="size-4 text-primary" aria-hidden />
          Todo al día: no hay nada pendiente.
        </div>
      ) : (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {attention.map((item) => {
            const config = attentionConfig(item.key)
            return (
              <li key={item.key}>
                <Link
                  href={config.href}
                  className={cn(
                    "group flex items-center justify-between gap-3 rounded-lg border p-3 text-sm transition-colors hover:bg-muted",
                    SEVERITY_STYLE[item.severity],
                  )}
                >
                  <span className="font-medium">{config.text(item.count)}</span>
                  <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground group-hover:text-foreground">
                    {config.cta} <ArrowRight className="size-3.5" aria-hidden />
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

export function RecentActivity({ activity, myId }: { activity: Summary["activity"]; myId: string }) {
  const now = new Date()
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Actividad reciente</CardTitle>
      </CardHeader>
      <CardContent>
        {activity.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no hay actividad. Aquí verás lo que hagan las personas, el asistente y el sistema.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {activity.map((row) => {
              const text = describeActivity(row)
              return (
                <li key={row.id} className="flex items-center justify-between gap-4 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{text}</p>
                    <p className="text-xs text-muted-foreground">{actorLabel(row, myId)}</p>
                  </div>
                  <time dateTime={row.occurredAt} title={new Date(row.occurredAt).toLocaleString("es-ES")} className="shrink-0 text-xs text-muted-foreground">
                    {relativeTime(row.occurredAt, now)}
                  </time>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
