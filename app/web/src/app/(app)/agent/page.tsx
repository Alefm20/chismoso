import { Suspense } from "react"
import { ApiError } from "@/lib/api/client"
import type { AuditEvent, BackgroundTask } from "@/lib/api/agent-types"
import type { OutreachDraft } from "@/lib/api/communication-types"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TasksTable } from "@/components/app/agent/tasks-table"
import { AuditTable } from "@/components/app/agent/audit-table"
import { PendingApprovalsList } from "@/components/app/agent/pending-approvals-list"
import { BrainTab } from "@/components/app/agent/brain/brain-tab"
import type { KnowledgeOverview } from "@/lib/api/knowledge-types"
import { RevealGroup } from "@/components/ui/reveal"
import type { AgentGoal, AgentRun, AgentRunDetail } from "@/lib/api/autonomy-types"
import type { SearchDefinition } from "@/lib/api/search-types"
import { GoalsTab } from "@/components/app/agent/goals-tab"
import { RunsTab } from "@/components/app/agent/runs-tab"
import { PlansTab } from "@/components/app/agent/plans-tab"
import { RunDetail } from "@/components/app/agent/run-detail"
import type { ProposalBlockData } from "@/lib/api/assistant-types"
import type { SystemSettings } from "@/lib/api/autonomy-types"
import { KillSwitchBanner } from "@/components/app/header/kill-switch-banner"

const TABS = ["brain", "tasks", "audit", "approvals", "goals", "runs", "planes"] as const
type SearchParams = Promise<{ tab?: string; run?: string }>

// TasksController/AuditController declaran su query (status/entityType)
// como obligatoria (les falta @ApiQuery({ required: false })), igual que
// el gap ya visto en drafts; se llama con fetch directo sin filtros.
async function fetchJson<T>(path: string): Promise<T> {
  const res = await fetch(`${process.env.API_URL}${path}`, {
    headers: { "X-Client-Key": process.env.WEB_CLIENT_KEY ?? "" },
  })
  if (!res.ok) throw new ApiError(res.status, res.statusText)
  return res.json() as Promise<T>
}

// Si falla una lectura de autonomía, su pestaña muestra el error sin romper
// las demás.
function settle<T>(p: Promise<T>): Promise<{ data: T | null; error: string | null }> {
  return p.then(
    (data) => ({ data, error: null }),
    (err: unknown) => ({ data: null, error: err instanceof Error ? err.message : "Error inesperado" }),
  )
}

async function AgentCenterData({ searchParams }: { searchParams: SearchParams }) {
  const { tab, run } = await searchParams
  const runId = run && /^[0-9a-f-]{36}$/i.test(run) ? run : undefined
  const activeTab = runId ? "runs" : TABS.find((t) => t === tab) ?? "brain"
  const [tasks, auditEvents, drafts, knowledge, goals, runs, searches, runDetail, proposals, system] = await Promise.all([
    fetchJson<BackgroundTask[]>("/tasks"),
    fetchJson<AuditEvent[]>("/audit"),
    fetchJson<OutreachDraft[]>("/drafts"),
    // Si /knowledge/* falla no rompe las otras pestañas: la de Cerebro
    // muestra su propio estado de error.
    fetchJson<KnowledgeOverview>("/knowledge/overview").then(
      (overview) => ({ overview, error: null }),
      (err: unknown) => ({
        overview: null,
        error: err instanceof Error ? err.message : "Error inesperado",
      }),
    ),
    settle(fetchJson<AgentGoal[]>("/goals")),
    settle(fetchJson<AgentRun[]>("/agent-runs")),
    settle(fetchJson<SearchDefinition[]>("/search-definitions")),
    runId ? settle(fetchJson<AgentRunDetail>(`/agent-runs/${runId}`)) : Promise.resolve(null),
    // Acciones que el agente propone y la persona confirma (AC11), junto a las del chat.
    settle(fetchJson<ProposalBlockData[]>("/assistant/proposals?status=PENDING")),
    settle(fetchJson<SystemSettings>("/system-settings")),
  ])
  const pendingProposals = proposals.data ?? []

  const pendingDrafts = drafts.filter((d) => d.status === "DRAFT" || d.status === "REJECTED")

  return (
    // key: con la página ya abierta, un enlace ?tab=/?run= (p. ej. desde la
    // campana) debe cambiar de pestaña; defaultValue solo vale al montar.
    <div className="space-y-4">
    <KillSwitchBanner active={Boolean(system.data?.killSwitch)} since={system.data?.killSwitchAt} timeZone={system.data?.sendLimits?.timezone} />
    <Tabs key={`${activeTab}:${runId ?? ""}`} defaultValue={activeTab}>
      <TabsList>
        <TabsTrigger value="brain">Cerebro</TabsTrigger>
        <TabsTrigger value="tasks">Tareas {tasks.length > 0 ? `(${tasks.length})` : ""}</TabsTrigger>
        <TabsTrigger value="audit">Auditoría</TabsTrigger>
        <TabsTrigger value="approvals">
          Aprobaciones pendientes{" "}
          {pendingDrafts.length + pendingProposals.length > 0 ? `(${pendingDrafts.length + pendingProposals.length})` : ""}
        </TabsTrigger>
        <TabsTrigger value="goals">Objetivos</TabsTrigger>
        <TabsTrigger value="runs">Ejecuciones</TabsTrigger>
        <TabsTrigger value="planes">Planes</TabsTrigger>
      </TabsList>

      <TabsContent value="brain" reveal={false}>
        <BrainTab overview={knowledge.overview} error={knowledge.error} />
      </TabsContent>

      <TabsContent value="tasks">
        <TasksTable tasks={tasks} />
      </TabsContent>

      <TabsContent value="audit">
        <AuditTable events={auditEvents} />
      </TabsContent>

      <TabsContent value="approvals">
        {proposals.error && (
          <p className="mb-2 text-sm text-destructive">No se pudieron cargar las acciones propuestas: {proposals.error}</p>
        )}
        <PendingApprovalsList drafts={pendingDrafts} proposals={pendingProposals} />
      </TabsContent>

      <TabsContent value="goals">
        {goals.error ? (
          <p className="text-sm text-destructive">No se pudieron cargar los objetivos: {goals.error}</p>
        ) : (
          <GoalsTab
            goals={goals.data ?? []}
            searches={(searches.data ?? []).map((s) => ({ id: s.id, name: s.name }))}
          />
        )}
      </TabsContent>

      <TabsContent value="runs">
        <div className="space-y-6">
          {runDetail?.error && (
            <p className="text-sm text-destructive">No se pudo cargar la ejecución: {runDetail.error}</p>
          )}
          {runDetail?.data && <RunDetail key={runDetail.data.id} run={runDetail.data} />}
          {runs.error ? (
            <p className="text-sm text-destructive">No se pudieron cargar las ejecuciones: {runs.error}</p>
          ) : (
            <RunsTab runs={runs.data ?? []} selectedId={runId} />
          )}
        </div>
      </TabsContent>

      <TabsContent value="planes">
        <PlansTab />
      </TabsContent>
    </Tabs>
    </div>
  )
}

export default function AgentCenterPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <RevealGroup className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Centro del agente</h1>
        <p className="text-sm text-muted-foreground">
          Lo que el agente sabe de ti (conocimiento confirmado, propuesto y su procedencia),
          sus tareas, ejecuciones, resultados, errores y aprobaciones pendientes.
        </p>
      </div>

      <Suspense fallback={<Skeleton className="h-96 w-full" />}>
        <AgentCenterData searchParams={searchParams} />
      </Suspense>
    </RevealGroup>
  )
}
