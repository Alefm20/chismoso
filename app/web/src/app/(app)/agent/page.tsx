import { Suspense } from "react"
import { apiFetch } from "@/lib/api/client"
import { getMe } from "@/lib/session/server"
import { attempt } from "@/server-actions/result"
import type { AuditEvent, BackgroundTask } from "@/lib/api/agent-types"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { TasksTable } from "@/components/app/agent/tasks-table"
import { AuditTable } from "@/components/app/agent/audit-table"
import { PendingApprovalsList } from "@/components/app/agent/pending-approvals-list"
import { BrainTab } from "@/components/app/agent/brain/brain-tab"
import type { KnowledgeOverview } from "@/lib/api/knowledge-types"
import { RevealGroup } from "@/components/ui/reveal"
import type { AgentGoal, AgentRun, AgentRunDetail } from "@/lib/api/autonomy-types"
import { GoalsTab } from "@/components/app/agent/goals-tab"
import { RunsTab } from "@/components/app/agent/runs-tab"
import { PlansTab } from "@/components/app/agent/plans-tab"
import { RunDetail } from "@/components/app/agent/run-detail"
import type { ProposalView } from "@/lib/api/assistant-types"
import type { SystemSettings } from "@/lib/api/autonomy-types"
import { KillSwitchBanner } from "@/components/app/header/kill-switch-banner"
import { RefreshError } from "@/components/app/access/refresh-error"
import { PageGuard } from "@/components/app/access/page-guard"

const TABS = ["brain", "tasks", "audit", "approvals", "goals", "runs", "planes"] as const
type SearchParams = Promise<{ tab?: string; run?: string }>

// Rutas sin query ni respuesta en OpenAPI: apiFetch. Si falla una lectura, su pestaña
// muestra el error sin romper las demás.
const read = <T,>(path: string) => attempt(() => apiFetch<T>(path))

const NOTHING = { data: null, error: null }

async function AgentCenterData({ searchParams }: { searchParams: SearchParams }) {
  const { tab, run } = await searchParams
  const runId = run && /^[0-9a-f-]{36}$/i.test(run) ? run : undefined
  const { permissions } = await getMe()
  // Lo que su rol no le deja ver ni se pide ni tiene pestaña.
  const sees = { tasks: permissions.includes("ejecuciones.ver"), audit: permissions.includes("auditoria.ver") }
  const visible = TABS.filter((t) => (t !== "tasks" || sees.tasks) && (t !== "audit" || sees.audit))
  const activeTab = runId ? "runs" : visible.find((t) => t === tab) ?? "brain"
  const [tasks, audit, knowledge, goals, runs, runDetail, proposals, system] = await Promise.all([
    sees.tasks ? read<BackgroundTask[]>("/tasks") : NOTHING,
    sees.audit ? read<{ items: AuditEvent[] }>("/audit") : NOTHING,
    read<KnowledgeOverview>("/knowledge/overview"),
    read<AgentGoal[]>("/goals"),
    read<AgentRun[]>("/agent-runs"),
    runId ? read<AgentRunDetail>(`/agent-runs/${runId}`) : Promise.resolve(null),
    // Acciones que el agente propone y la persona confirma (AC11), junto a las del chat.
    read<ProposalView[]>("/assistant/proposals?status=PENDING"),
    read<SystemSettings>("/system-settings"),
  ])
  const pendingProposals = proposals.data ?? []

  return (
    // key: con la página ya abierta, un enlace ?tab=/?run= (p. ej. desde la
    // campana) debe cambiar de pestaña; defaultValue solo vale al montar.
    <div className="space-y-4">
    <KillSwitchBanner active={Boolean(system.data?.killSwitch)} since={system.data?.killSwitchAt} />
    <Tabs key={`${activeTab}:${runId ?? ""}`} defaultValue={activeTab}>
      <TabsList>
        <TabsTrigger value="brain">Memoria</TabsTrigger>
        {sees.tasks && <TabsTrigger value="tasks">Tareas {tasks.data?.length ? `(${tasks.data.length})` : ""}</TabsTrigger>}
        {sees.audit && <TabsTrigger value="audit">Auditoría</TabsTrigger>}
        <TabsTrigger value="approvals">
          Aprobaciones pendientes{" "}
          {pendingProposals.length > 0 ? `(${pendingProposals.length})` : ""}
        </TabsTrigger>
        <TabsTrigger value="goals">Agentes programados</TabsTrigger>
        <TabsTrigger value="runs">Ejecuciones</TabsTrigger>
        <TabsTrigger value="planes">Planes</TabsTrigger>
      </TabsList>

      <TabsContent value="brain" reveal={false}>
        <BrainTab overview={knowledge.data} error={knowledge.error} status={knowledge.error === null ? undefined : knowledge.status} />
      </TabsContent>

      <TabsContent value="tasks">
        {tasks.error ? (
          <p className="text-sm text-destructive">No se pudieron cargar las tareas: {tasks.error}</p>
        ) : (
          <TasksTable tasks={tasks.data ?? []} />
        )}
      </TabsContent>

      <TabsContent value="audit">
        {audit.error ? (
          <p className="text-sm text-destructive">No se pudo cargar la auditoría: {audit.error}</p>
        ) : (
          <AuditTable events={audit.data?.items ?? []} />
        )}
      </TabsContent>

      <TabsContent value="approvals">
        {proposals.error !== null ? (
          <RefreshError title="No se pudieron cargar las propuestas" description={proposals.error} />
        ) : (
          <PendingApprovalsList initial={pendingProposals} />
        )}
      </TabsContent>

      <TabsContent value="goals">
        {goals.error ? (
          <p className="text-sm text-destructive">No se pudieron cargar los agentes programados: {goals.error}</p>
        ) : (
          <GoalsTab goals={goals.data ?? []} />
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
    <PageGuard permission="ia.usar">
      <RevealGroup className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold">Centro del agente</h1>
          <p className="text-sm text-muted-foreground">
            La memoria de la empresa (lo que se sabe, lo que falta por confirmar y de dónde salió)
            y lo que hace el agente: tareas, ejecuciones, resultados, errores y aprobaciones pendientes.
          </p>
        </div>

        <Suspense fallback={<Skeleton className="h-96 w-full" />}>
          <AgentCenterData searchParams={searchParams} />
        </Suspense>
      </RevealGroup>
    </PageGuard>
  )
}
