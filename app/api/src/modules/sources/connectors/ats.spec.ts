import { afterEach, describe, expect, it, vi } from 'vitest';
import { configureAtsConnector, detectAtsBoards, fetchAtsBoard, atsConnector } from './ats.js';

afterEach(() => vi.restoreAllMocks());

describe('detectAtsBoards', () => {
  it('reconoce Greenhouse, Lever y Ashby en los enlaces de una web', () => {
    expect(
      detectAtsBoards([
        'https://boards.greenhouse.io/acme',
        'https://job-boards.greenhouse.io/acme/jobs/123',
        'https://jobs.lever.co/globex/abc-def',
        'https://jobs.ashbyhq.com/initech?utm=x',
        'https://acme.com/careers',
      ]),
    ).toEqual([
      { provider: 'GREENHOUSE', token: 'acme' },
      { provider: 'LEVER', token: 'globex' },
      { provider: 'ASHBY', token: 'initech' },
    ]);
  });

  it('ignora enlaces sin token o de otros dominios', () => {
    expect(detectAtsBoards(['https://boards.greenhouse.io/', 'https://example.com/jobs.lever.co/x'])).toEqual([]);
  });
});

describe('fetchAtsBoard', () => {
  it('Greenhouse: título, ubicación, URL y descripción', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        jobs: [
          {
            title: 'Backend Engineer',
            absolute_url: 'https://boards.greenhouse.io/acme/jobs/1',
            location: { name: 'Remote - Spain' },
            content: '&lt;p&gt;Node&lt;/p&gt;',
            first_published: '2026-11-10T04:49:33-05:00',
          },
        ],
      }),
    );
    const [job] = await fetchAtsBoard({ provider: 'GREENHOUSE', token: 'acme' }, 'Acme');
    expect(job).toMatchObject({
      title: 'Backend Engineer',
      company: { name: 'Acme' },
      location: 'Remote - Spain',
      modality: 'remote',
      originalUrl: 'https://boards.greenhouse.io/acme/jobs/1',
    });
    expect(job.description).toContain('Node');
  });

  it('Lever: modalidad y tipo de contrato', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json([
        {
          text: 'Frontend Dev',
          hostedUrl: 'https://jobs.lever.co/globex/1',
          categories: { location: 'Madrid', commitment: 'Full-time' },
          workplaceType: 'hybrid',
          descriptionPlain: 'React',
          createdAt: 1786469891368,
        },
      ]),
    );
    const [job] = await fetchAtsBoard({ provider: 'LEVER', token: 'globex' }, 'Globex');
    expect(job).toMatchObject({ title: 'Frontend Dev', modality: 'hybrid', contractType: 'full_time', location: 'Madrid' });
  });

  it('Ashby: remoto y URL de la oferta', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        jobs: [
          {
            title: ' Data Engineer',
            jobUrl: 'https://jobs.ashbyhq.com/initech/1',
            location: 'Barcelona',
            isRemote: true,
            employmentType: 'FullTime',
            descriptionPlain: 'Python',
            publishedAt: '2026-04-07T17:12:35.753+00:00',
          },
        ],
      }),
    );
    const [job] = await fetchAtsBoard({ provider: 'ASHBY', token: 'initech' }, 'Initech');
    expect(job).toMatchObject({ title: 'Data Engineer', modality: 'remote', originalUrl: 'https://jobs.ashbyhq.com/initech/1' });
  });
});

describe('atsConnector', () => {
  it('lee los tableros de las empresas que le da el proveedor y filtra', async () => {
    configureAtsConnector(async () => [
      { companyName: 'Acme', boards: [{ provider: 'GREENHOUSE', token: 'acme' }] },
    ]);
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        jobs: [
          { title: 'React Dev', absolute_url: 'https://boards.greenhouse.io/acme/jobs/1', location: { name: 'Remote' }, content: '' },
          { title: 'Accountant', absolute_url: 'https://boards.greenhouse.io/acme/jobs/2', location: { name: 'NYC' }, content: '' },
        ],
      }),
    );
    const jobs = await atsConnector.fetch({ terms: ['react'] });
    expect(jobs.map((j) => j.title)).toEqual(['React Dev']);
  });

  it('un tablero que falla no impide leer los demás', async () => {
    configureAtsConnector(async () => [
      { companyName: 'Acme', boards: [{ provider: 'GREENHOUSE', token: 'acme' }] },
      { companyName: 'Globex', boards: [{ provider: 'LEVER', token: 'globex' }] },
    ]);
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('', { status: 404 }))
      .mockResolvedValueOnce(Response.json([{ text: 'Dev', hostedUrl: 'https://jobs.lever.co/globex/1', categories: {} }]));
    const jobs = await atsConnector.fetch();
    expect(jobs.map((j) => j.company.name)).toEqual(['Globex']);
  });
});
