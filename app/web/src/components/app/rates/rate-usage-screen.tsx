"use client"
// Qué serie de tasas usa la empresa para cada fin, y una prueba de conversión. Cambiarla pide
// tasas.editar; sin él, solo se mira.
import { useMemo, useState } from "react"
import { toast } from "sonner"
import { SelectField } from "@/components/ds/forms/fields"
import { Can } from "@/components/ds/permissions/permissions"
import { DetailScreen, InfoCard } from "@/components/ds/screens/detail-screen"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { NoPermission } from "@/components/ds/states/no-permission"
import { useApiQuery } from "@/hooks/use-api-query"
import { errorMessage, unwrapAction } from "@/lib/api/api-errors"
import { USAGE_HINT, USAGE_LABEL, type RateUsage } from "@/lib/fx/rates"
import { getRatesSetup, setRateUsage } from "@/server-actions/rates"
import { RateCalculator } from "./rate-calculator"
import { UsageStatus } from "./usage-status"

export function RateUsageScreen() {
  const setup = useApiQuery(async () => unwrapAction(await getRatesSetup()))
  const [saving, setSaving] = useState(false)
  const data = setup.data
  const options = useMemo(() => (data?.series ?? []).map((s) => ({ value: s.key, label: s.name })), [data])

  async function choose(usage: RateUsage, seriesKey: string) {
    setSaving(true)
    try {
      unwrapAction(await setRateUsage(usage, seriesKey))
      toast.success(`${USAGE_LABEL[usage]} usará ${options.find((o) => o.value === seriesKey)?.label ?? seriesKey}`)
      await setup.reload()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  if (setup.status === 403) return <NoPermission />
  if (setup.error) return <ErrorState description={setup.error} onRetry={() => void setup.reload()} retrying={setup.loading} />
  if (!data) return <LoadingState rows={4} />

  const usage = (
    <div className="grid gap-4 md:grid-cols-3">
      {data.usage.map((u) => (
        <InfoCard key={u.usage} title={USAGE_LABEL[u.usage]} description={USAGE_HINT[u.usage]}>
          <div className="flex flex-col gap-3">
            <Can permission="tasas.editar" fallback={u.seriesName && <p>{u.seriesName}</p>}>
              <SelectField
                id={`usage-${u.usage}`}
                label={`Serie para ${USAGE_LABEL[u.usage]}`}
                placeholder="Elige una serie"
                options={options}
                // Una serie archivada ya no está entre las opciones: se pide otra.
                value={options.some((o) => o.value === u.seriesKey) ? u.seriesKey : null}
                disabled={saving}
                onValueChange={(seriesKey) => void choose(u.usage, seriesKey)}
              />
            </Can>
            <UsageStatus item={u} series={data.series} today={data.today} />
          </div>
        </InfoCard>
      ))}
    </div>
  )
  return (
    <DetailScreen
      backHref="/rates"
      backLabel="Tasas de cambio"
      title="Qué tasa se usa"
      description="Cada precio se pasa a USD con la serie de su fin y la tasa del día del precio."
      tabs={[
        { id: "usage", label: "Para cada fin", content: usage },
        { id: "try", label: "Probar una conversión", content: <RateCalculator series={options} defaultSeries={data.usage.find((u) => options.some((o) => o.value === u.seriesKey))?.seriesKey ?? undefined} today={data.today} /> },
      ]}
    />
  )
}
