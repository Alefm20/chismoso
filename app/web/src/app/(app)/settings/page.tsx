import { Suspense } from "react"
import { apiFetch } from "@/lib/api/client"
import { attempt } from "@/server-actions/result"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { RevealGroup } from "@/components/ui/reveal"
import type { SystemSettings } from "@/lib/api/autonomy-types"
import { AutonomyPoliciesSection } from "@/components/app/settings/autonomy-policies-section"
import { BrowserReaderSection } from "@/components/app/settings/browser-reader-section"
import { BudgetsSection } from "@/components/app/settings/budgets-section"
import { KillSwitchSection } from "@/components/app/settings/kill-switch-section"
import { PageGuard } from "@/components/app/access/page-guard"

const TABS = ["autonomy", "budgets", "kill-switch", "browser-reader"] as const
type SearchParams = Promise<{ tab?: string }>

async function SettingsData({ searchParams }: { searchParams: SearchParams }) {
  const { tab } = await searchParams
  const activeTab = TABS.find((t) => t === tab) ?? "autonomy"
  const system = await attempt(() => apiFetch<SystemSettings>("/system-settings"))
  const settings = system.data
  const settingsError = (
    <p role="alert" className="text-sm text-destructive">
      No se pudieron cargar los ajustes del agente: {system.error}
    </p>
  )

  return (
    // key: un enlace ?tab= con la página abierta (p. ej. desde la campana) cambia de pestaña.
    <Tabs key={activeTab} defaultValue={activeTab}>
      <TabsList>
        <TabsTrigger value="autonomy">Autonomía</TabsTrigger>
        <TabsTrigger value="budgets">Presupuestos</TabsTrigger>
        <TabsTrigger value="kill-switch">
          Parada de emergencia{settings?.killSwitch ? " (activa)" : ""}
        </TabsTrigger>
        <TabsTrigger value="browser-reader">Lector con navegador</TabsTrigger>
      </TabsList>

      <TabsContent value="autonomy">
        {settings ? <AutonomyPoliciesSection policies={settings.autonomyPolicies} /> : settingsError}
      </TabsContent>

      <TabsContent value="budgets">
        {settings ? <BudgetsSection budgets={settings.budgets} /> : settingsError}
      </TabsContent>

      <TabsContent value="kill-switch">
        {settings ? (
          <KillSwitchSection enabled={settings.killSwitch} enabledAt={settings.killSwitchAt} />
        ) : (
          settingsError
        )}
      </TabsContent>

      <TabsContent value="browser-reader">
        <BrowserReaderSection />
      </TabsContent>
    </Tabs>
  )
}

export default function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <PageGuard permission="ia.configurar">
      <RevealGroup className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Configuración</h1>
          <p className="text-sm text-muted-foreground">
            Autonomía del agente, presupuestos diarios, parada de emergencia y lector con navegador.
          </p>
        </div>

        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <SettingsData searchParams={searchParams} />
        </Suspense>
      </RevealGroup>
    </PageGuard>
  )
}
