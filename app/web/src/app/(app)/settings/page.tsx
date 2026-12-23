import { Suspense } from "react"
import { api, unwrap } from "@/lib/api/client"
import type { ScoringConfig } from "@/lib/api/scoring-types"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { ActiveConfigSection } from "@/components/app/settings/active-config-section"
import { VersionHistoryTable } from "@/components/app/settings/version-history-table"
import { RevealGroup } from "@/components/ui/reveal"
import type { SystemSettings } from "@/lib/api/autonomy-types"
import { AutonomyPoliciesSection } from "@/components/app/settings/autonomy-policies-section"
import { BudgetsSection } from "@/components/app/settings/budgets-section"
import { KillSwitchSection } from "@/components/app/settings/kill-switch-section"
import { SendSettingsSection } from "@/components/app/settings/send-settings-section"
import { DoNotContactSection } from "@/components/app/settings/do-not-contact-section"
import type { DoNotContactEntry } from "@/lib/api/send-types"

const TABS = ["scoring", "autonomy", "budgets", "send", "kill-switch"] as const
type SearchParams = Promise<{ tab?: string }>

// Sin configuración activa, el backend responde 404 (NotFoundException) en
// vez de un cuerpo vacío; aquí se trata como "todavía no hay nada" en vez
// de un error, para que el formulario de creación siga disponible.
async function fetchActiveConfig(): Promise<ScoringConfig | null> {
  const res = await fetch(`${process.env.API_URL}/scoring-config`, {
    headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
  })
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`No se pudo cargar la configuración activa (${res.status})`)
  return res.json() as Promise<ScoringConfig>
}

async function SettingsData({ searchParams }: { searchParams: SearchParams }) {
  const { tab } = await searchParams
  const activeTab = TABS.find((t) => t === tab) ?? "scoring"
  const [active, versions, system, dnc] = await Promise.all([
    fetchActiveConfig(),
    api.GET("/scoring-config/versions").then((r) => unwrap<ScoringConfig[]>(r)),
    // Si falla, solo se avisa en sus pestañas: el Motor de encaje sigue igual.
    api.GET("/system-settings").then(
      (r) => ({ data: unwrap<SystemSettings>(r), error: null }),
      (err: unknown) => ({ data: null, error: err instanceof Error ? err.message : "Error inesperado" }),
    ).catch((err: unknown) => ({ data: null, error: err instanceof Error ? err.message : "Error inesperado" })),
    api.GET("/do-not-contact").then(
      (r) => ({ data: unwrap<DoNotContactEntry[]>(r), error: null }),
      (err: unknown) => ({ data: null, error: err instanceof Error ? err.message : "Error inesperado" }),
    ),
  ])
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
        <TabsTrigger value="scoring">Motor de encaje</TabsTrigger>
        <TabsTrigger value="autonomy">Autonomía</TabsTrigger>
        <TabsTrigger value="budgets">Presupuestos</TabsTrigger>
        <TabsTrigger value="send">Envíos y no contactar</TabsTrigger>
        <TabsTrigger value="kill-switch">
          Parada de emergencia{settings?.killSwitch ? " (activa)" : ""}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="scoring">
        <ScoringTabs active={active} versions={versions} />
      </TabsContent>

      <TabsContent value="autonomy">
        {settings ? <AutonomyPoliciesSection policies={settings.autonomyPolicies} /> : settingsError}
      </TabsContent>

      <TabsContent value="budgets">
        {settings ? <BudgetsSection budgets={settings.budgets} /> : settingsError}
      </TabsContent>

      <TabsContent value="send">
        <div className="space-y-4">
          {settings ? <SendSettingsSection limits={settings.sendLimits} /> : settingsError}
          {dnc.data ? (
            <DoNotContactSection entries={dnc.data} timeZone={settings?.sendLimits.timezone} />
          ) : (
            <p role="alert" className="text-sm text-destructive">
              No se pudo cargar la lista de no contactar: {dnc.error}
            </p>
          )}
        </div>
      </TabsContent>

      <TabsContent value="kill-switch">
        {settings ? (
          <KillSwitchSection enabled={settings.killSwitch} enabledAt={settings.killSwitchAt} />
        ) : (
          settingsError
        )}
      </TabsContent>
    </Tabs>
  )
}

function ScoringTabs({
  active,
  versions,
}: {
  active: ScoringConfig | null
  versions: ScoringConfig[]
}) {
  return (
    <Tabs defaultValue="active">
      <TabsList>
        <TabsTrigger value="active">Activa</TabsTrigger>
        <TabsTrigger value="history">
          Historial {versions.length > 0 ? `(${versions.length})` : ""}
        </TabsTrigger>
      </TabsList>

      <TabsContent value="active">
        <ActiveConfigSection active={active} />
      </TabsContent>

      <TabsContent value="history">
        <VersionHistoryTable versions={versions} />
      </TabsContent>
    </Tabs>
  )
}

export default function SettingsPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <RevealGroup className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Configuración</h1>
        <p className="text-sm text-muted-foreground">
          Motor de encaje (criterios, pesos y umbral, versionado y auditado), autonomía del
          agente, presupuestos diarios, límites de envío y lista de no contactar, y parada de emergencia. Las
          fuentes de búsqueda se gestionan en el Centro de búsqueda y las preferencias de empleo
          en el Perfil.
        </p>
      </div>

      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <SettingsData searchParams={searchParams} />
      </Suspense>
    </RevealGroup>
  )
}
