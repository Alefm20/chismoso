import { afterEach, describe, expect, it, vi } from 'vitest';
import { createMaxunConnector, rowToOpportunity } from './maxun.js';

afterEach(() => vi.restoreAllMocks());

const env = { MAXUN_API_URL: 'http://localhost:8080', MAXUN_API_KEY: 'k', MAXUN_TECNOEMPLEO_ROBOT_ID: 'robot-1' };

describe('rowToOpportunity', () => {
  it('acepta etiquetas en español o inglés y resuelve el enlace relativo', () => {
    expect(
      rowToOpportunity(
        { Título: 'Desarrollador React', Empresa: 'Acme', Ubicación: 'Teletrabajo', Enlace: '/oferta/123' },
        'https://www.tecnoempleo.com',
      ),
    ).toMatchObject({
      title: 'Desarrollador React',
      company: { name: 'Acme' },
      location: 'Teletrabajo',
      modality: 'remote',
      originalUrl: 'https://www.tecnoempleo.com/oferta/123',
    });
  });

  it('descarta filas sin título, empresa o enlace', () => {
    expect(rowToOpportunity({ title: 'X' }, 'https://x')).toBeNull();
  });
});

describe('createMaxunConnector', () => {
  const connector = createMaxunConnector({
    sourceName: 'Tecnoempleo',
    robotIdEnv: 'MAXUN_TECNOEMPLEO_ROBOT_ID',
    baseUrl: 'https://www.tecnoempleo.com',
    env,
  });

  it('declara las variables que necesita (el catálogo muestra «Falta clave» sin ellas)', () => {
    expect(connector.requiredEnv).toEqual(['MAXUN_API_URL', 'MAXUN_API_KEY', 'MAXUN_TECNOEMPLEO_ROBOT_ID']);
  });

  it('ejecuta el robot con la clave y filtra lo extraído', async () => {
    const spy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        run: {
          status: 'success',
          data: [
            { Título: 'Desarrollador React', Empresa: 'Acme', Ubicación: 'Madrid', Enlace: 'https://www.tecnoempleo.com/o/1' },
            { Título: 'Técnico de sistemas', Empresa: 'Globex', Ubicación: 'Bilbao', Enlace: 'https://www.tecnoempleo.com/o/2' },
          ],
        },
      }),
    );
    const jobs = await connector.fetch({ terms: ['react'] });
    const [url, init] = spy.mock.calls[0];
    expect(url).toBe('http://localhost:8080/api/robots/robot-1/runs');
    expect((init!.headers as Record<string, string>)['x-api-key']).toBe('k');
    expect(jobs.map((j) => j.title)).toEqual(['Desarrollador React']);
  });

  it('si el robot falla, el error lo dice', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ run: { status: 'failed', data: [] } }));
    await expect(connector.fetch()).rejects.toThrow(/Maxun.*failed/);
  });
});
