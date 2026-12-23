import type { DiscoveryRunStatus, TriggerKind } from '../../generated/prisma/enums.js';

// Un lanzamiento abre un run por fuente casi a la vez (mismo bucle de
// triggerRuns); dos runs de la misma búsqueda y activador separados por
// menos de esto son el mismo lanzamiento.
export const LAUNCH_WINDOW_MS = 5_000;
// La bandeja enseña también lo terminado hace poco, para notificar el final.
export const ACTIVITY_RECENT_MS = 15 * 60 * 1000;

export interface ActivityRun {
  id: string;
  searchDefinitionId: string;
  searchDefinition: { name: string };
  source: { name: string };
  trigger: TriggerKind;
  status: DiscoveryRunStatus;
  startedAt: Date;
  finishedAt: Date | null;
  newCount: number;
  errorCount: number;
  errors: unknown;
}

export interface SearchLaunch {
  key: string;
  searchDefinitionId: string;
  name: string;
  trigger: TriggerKind;
  startedAt: Date;
  finishedAt: Date | null;
  status: 'RUNNING' | 'COMPLETED' | 'FAILED';
  total: number;
  finished: number;
  failed: number;
  noConnector: number;
  newCount: number;
  currentSource: string | null;
  errors: { source: string; message: string }[];
}

function errorMessage(errors: unknown): string {
  if (errors && typeof errors === 'object' && 'message' in errors) {
    return String((errors as { message: unknown }).message);
  }
  return 'error desconocido';
}

export function groupRunsIntoLaunches(runs: ActivityRun[]): SearchLaunch[] {
  const sorted = [...runs].sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime());
  const groups: ActivityRun[][] = [];
  for (const run of sorted) {
    const group = groups.find(
      (g) =>
        g[0].searchDefinitionId === run.searchDefinitionId &&
        g[0].trigger === run.trigger &&
        run.startedAt.getTime() - g[0].startedAt.getTime() <= LAUNCH_WINDOW_MS,
    );
    if (group) group.push(run);
    else groups.push([run]);
  }

  return groups
    .map((group): SearchLaunch => {
      const first = group[0];
      const running = group.filter((r) => r.status === 'RUNNING');
      const failedRuns = group.filter((r) => r.status === 'FAILED');
      const finishedTimes = group.map((r) => r.finishedAt?.getTime()).filter((t): t is number => t !== undefined);
      const done = running.length === 0;
      return {
        // El id del primer run (por inicio) no cambia entre consultas.
        key: first.id,
        searchDefinitionId: first.searchDefinitionId,
        name: first.searchDefinition.name,
        trigger: first.trigger,
        startedAt: first.startedAt,
        finishedAt: done && finishedTimes.length ? new Date(Math.max(...finishedTimes)) : null,
        status: !done ? 'RUNNING' : failedRuns.length ? 'FAILED' : 'COMPLETED',
        total: group.length,
        finished: group.length - running.length,
        failed: failedRuns.length,
        noConnector: group.filter((r) => r.status === 'NO_CONNECTOR').length,
        newCount: group.reduce((sum, r) => sum + r.newCount, 0),
        currentSource: running[0]?.source.name ?? null,
        errors: failedRuns.map((r) => ({ source: r.source.name, message: errorMessage(r.errors) })),
      };
    })
    .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
}
