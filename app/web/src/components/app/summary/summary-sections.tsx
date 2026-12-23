import Link from "next/link"
import { ArrowRight, CheckCircle2, Circle, TrendingDown, TrendingUp } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import type { Summary } from "@/lib/api/summary-types"
import { cn } from "cn"
import {
  ATTENTION_CONFIG,
  KPI_CONFIG,
  actorLabel,
  activityHref,
  describeActivity,
  relativeTime,
  setupSteps,
  trendOf,
} from "./summary-format"

const SEVERITY_STYLE = {
  error: "border-destructive/40 bg-destructive/5",
  warning: "border-amber-500/40 bg-amber-500/5",
  info: "border-border bg-muted/40",
} as const

export function SetupGuide({ setup }: { setup: Summary["setup"] }) {
  const steps = setupSteps(setup)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Primeros pasos</CardTitle>
        <p className="text-sm text-muted-foreground">
          Todavía no hay datos. Estos pasos dejan FindWork listo para trabajar.
        </p>
      </CardHeader>
      <CardContent>
        <ol className="grid gap-2 sm:grid-cols-2">
          {steps.map((step, i) => (
            <li key={step.label}>
              <Link
                href={step.href}
                className="flex items-start gap-3 rounded-lg border border-border p-3 transition-colors hover:bg-muted"
              >
                {step.done ? (
                  <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-primary" aria-label="Hecho" />
                ) : (
                  <Circle className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-label="Pendiente" />
                )}
                <span>
                  <span className={cn("block text-sm font-medium", step.done && "text-muted-foreground line-through")}>
                    {i + 1}. {step.label}
                  </span>
                  <span className="block text-xs text-muted-foreground">{step.detail}</span>
                </span>
              </Link>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  )
}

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
            const config = ATTENTION_CONFIG[item.key]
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

export function KpiCards({ kpis, period }: { kpis: Summary["kpis"]; period: number }) {
  return (
    <>
      {KPI_CONFIG.map((config) => {
        const kpi = kpis[config.key]
        const trend = trendOf(kpi)
        return (
          <Link key={config.key} href={config.href} className="group block rounded-xl focus-visible:outline-2 focus-visible:outline-ring">
            <Card className="h-full transition-colors group-hover:bg-muted/50">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-medium text-muted-foreground">{config.label}</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1">
                <div className="flex items-end justify-between">
                  <span className="text-2xl font-bold tabular-nums">{kpi.value.toLocaleString("es-ES")}</span>
                  {trend && (
                    <Badge variant={trend.direction === "up" || trend.direction === "new" ? "default" : "outline"}>
                      {trend.direction === "up" && <TrendingUp className="size-3" aria-hidden />}
                      {trend.direction === "down" && <TrendingDown className="size-3" aria-hidden />}
                      {trend.label}
                    </Badge>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {config.key === "activeApplications"
                    ? "En curso ahora"
                    : `Últimos ${period} días${trend ? ` · vs. ${kpi.previous} antes` : ""}`}
                </p>
              </CardContent>
            </Card>
          </Link>
        )
      })}
    </>
  )
}

export function RecentActivity({ activity }: { activity: Summary["activity"] }) {
  const now = new Date()
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Actividad reciente</CardTitle>
      </CardHeader>
      <CardContent>
        {activity.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Aún no hay actividad. Aquí verás lo que hagas tú, el agente y el sistema.
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {activity.map((row) => {
              const href = activityHref(row)
              const text = describeActivity(row)
              return (
                <li key={row.id} className="flex items-center justify-between gap-4 py-2.5">
                  <div className="min-w-0">
                    {href ? (
                      <Link href={href} className="block truncate text-sm font-medium hover:underline">
                        {text}
                      </Link>
                    ) : (
                      <p className="truncate text-sm font-medium">{text}</p>
                    )}
                    <p className="text-xs text-muted-foreground">{actorLabel(row)}</p>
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
