import { describe, expect, it } from 'vitest';
import { groupRunsIntoLaunches, type ActivityRun } from './activity.js';

const T0 = new Date('2026-11-23T03:40:48.000Z');
const at = (ms: number) => new Date(T0.getTime() + ms);

function run(overrides: Partial<ActivityRun>): ActivityRun {
  return {
    id: 'r',
    searchDefinitionId: 'd1',
    searchDefinition: { name: 'Restaurantes en Madrid' },
    source: { name: 'OpenStreetMap' },
    trigger: 'MANUAL',
    status: 'RUNNING',
    startedAt: T0,
    finishedAt: null,
    newCount: 0,
    errorCount: 0,
    errors: null,
    ...overrides,
  };
}

describe('groupRunsIntoLaunches', () => {
  it('agrupa las fuentes de un mismo lanzamiento y cuenta su progreso', () => {
    const [launch, ...rest] = groupRunsIntoLaunches([
      run({ id: 'a', source: { name: 'RemoteOK' }, status: 'COMPLETED', finishedAt: at(5000), newCount: 4 }),
      run({ id: 'b', source: { name: 'Adzuna' }, startedAt: at(30) }),
    ]);
    expect(rest).toHaveLength(0);
    expect(launch).toMatchObject({
      searchDefinitionId: 'd1',
      name: 'Restaurantes en Madrid',
      trigger: 'MANUAL',
      total: 2,
      finished: 1,
      failed: 0,
      newCount: 4,
      status: 'RUNNING',
      currentSource: 'Adzuna',
    });
  });

  it('separa lanzamientos distintos de la misma búsqueda', () => {
    const launches = groupRunsIntoLaunches([
      run({ id: 'a' }),
      run({ id: 'b', startedAt: at(60_000) }),
    ]);
    expect(launches).toHaveLength(2);
    // El más reciente primero.
    expect(launches[0].startedAt.getTime()).toBe(at(60_000).getTime());
  });

  it('separa por activador aunque coincidan en el tiempo', () => {
    expect(groupRunsIntoLaunches([run({ id: 'a' }), run({ id: 'b', trigger: 'AGENT' })])).toHaveLength(2);
  });

  it('un lanzamiento terminado con algún fallo es FAILED y trae los mensajes', () => {
    const [launch] = groupRunsIntoLaunches([
      run({
        id: 'a',
        status: 'FAILED',
        finishedAt: at(72_000),
        errorCount: 1,
        errors: { message: 'The operation was aborted due to timeout' },
      }),
    ]);
    expect(launch).toMatchObject({ status: 'FAILED', finished: 1, failed: 1, currentSource: null });
    expect(launch.errors).toEqual([{ source: 'OpenStreetMap', message: 'The operation was aborted due to timeout' }]);
    expect(launch.finishedAt?.getTime()).toBe(at(72_000).getTime());
  });

  it('sin conector cuenta como terminado, no como fallo', () => {
    const [launch] = groupRunsIntoLaunches([
      run({ id: 'a', status: 'COMPLETED', finishedAt: at(1000), newCount: 2 }),
      run({ id: 'b', status: 'NO_CONNECTOR', finishedAt: at(0) }),
    ]);
    expect(launch).toMatchObject({ status: 'COMPLETED', finished: 2, failed: 0, noConnector: 1 });
  });

  it('la clave del lanzamiento es estable entre consultas', () => {
    const first = groupRunsIntoLaunches([run({ id: 'a' }), run({ id: 'b', startedAt: at(20) })]);
    const second = groupRunsIntoLaunches([run({ id: 'b', startedAt: at(20) }), run({ id: 'a' })]);
    expect(first[0].key).toBe(second[0].key);
  });
});
