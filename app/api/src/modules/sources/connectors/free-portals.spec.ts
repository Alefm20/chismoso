import { afterEach, describe, expect, it, vi } from 'vitest';
import { himalayasConnector } from './himalayas.js';
import { getOnBoardConnector } from './getonboard.js';
import { remotiveConnector } from './remotive.js';
import { hnWhoIsHiringConnector, parseHnJob } from './hn-whoishiring.js';
import { findConnectorBySourceName } from './index.js';
import { workingNomadsConnector } from './workingnomads.js';

// Respuestas reducidas de las APIs reales (muestras del 2026-11-23).
const json = (body: unknown, status = 200) => Response.json(body, { status });
const fetchSpy = () => vi.spyOn(globalThis, 'fetch');

afterEach(() => vi.restoreAllMocks());

describe('registro', () => {
  it('los cuatro portales gratuitos están registrados', () => {
    for (const name of ['Himalayas', 'Get on Board', 'Remotive', 'HN Who is hiring', 'Working Nomads']) {
      expect(findConnectorBySourceName(name)).toBeDefined();
    }
  });
});

describe('Himalayas', () => {
  it('busca por término y normaliza las ofertas', async () => {
    const spy = fetchSpy().mockResolvedValue(
      json({
        jobs: [
          {
            title: 'Senior React Engineer',
            companyName: 'Acme',
            excerpt: 'React y TypeScript',
            description: '<p>React</p>',
            categories: ['React', 'Frontend'],
            locationRestrictions: ['Spain'],
            minSalary: 50000,
            maxSalary: 70000,
            currency: 'EUR',
            employmentType: 'Full Time',
            pubDate: 1795438811,
            applicationLink: 'https://himalayas.app/companies/acme/jobs/senior-react',
            guid: 'https://himalayas.app/companies/acme/jobs/senior-react',
          },
        ],
      }),
    );
    const jobs = await himalayasConnector.fetch({ terms: ['react'] });
    expect((spy.mock.calls[0][0] as string)).toContain('himalayas.app/jobs/api/search?q=react');
    expect(jobs[0]).toMatchObject({
      title: 'Senior React Engineer',
      company: { name: 'Acme' },
      modality: 'remote',
      location: 'Spain',
      salaryMin: 50000,
      salaryCurrency: 'EUR',
      originalUrl: 'https://himalayas.app/companies/acme/jobs/senior-react',
    });
  });

  it('un error HTTP se propaga con el nombre del portal', async () => {
    fetchSpy().mockResolvedValue(new Response('', { status: 429 }));
    await expect(himalayasConnector.fetch()).rejects.toThrow(/Himalayas respondió 429/);
  });
});

describe('Get on Board', () => {
  it('normaliza modalidad, empresa, salario y enlace público', async () => {
    const spy = fetchSpy().mockResolvedValue(
      json({
        data: [
          {
            id: 'fullstack-42labs',
            attributes: {
              title: 'Fullstack Developer',
              description: '<ul><li>React</li></ul>',
              remote_modality: 'fully_remote',
              countries: ['Chile'],
              min_salary: 2800,
              max_salary: 3000,
              published_at: 1795107723,
              company: { data: { attributes: { name: '42Labs', web: 'https://42labs.cl' } } },
            },
            links: { public_url: 'https://www.getonbrd.com/jobs/fullstack-42labs' },
          },
        ],
        meta: { page: 1, total_pages: 1 },
      }),
    );
    const jobs = await getOnBoardConnector.fetch({ terms: ['react'] });
    expect((spy.mock.calls[0][0] as string)).toContain('getonbrd.com/api/v0/search/jobs?query=react');
    expect(jobs[0]).toMatchObject({
      title: 'Fullstack Developer',
      company: { name: '42Labs' },
      modality: 'remote',
      location: 'Chile',
      salaryMin: 2800,
      salaryCurrency: 'USD',
      originalUrl: 'https://www.getonbrd.com/jobs/fullstack-42labs',
    });
  });
});

describe('Remotive', () => {
  it('normaliza y enlaza a la oferta en Remotive (atribución)', async () => {
    fetchSpy().mockResolvedValue(
      json({
        jobs: [
          {
            url: 'https://remotive.com/remote-jobs/software-dev/backend-1',
            title: 'Backend Developer',
            company_name: 'Globex',
            tags: ['node', 'typescript'],
            publication_date: '2026-11-20T10:00:00',
            candidate_required_location: 'Europe',
            description: '<p>Node</p>',
          },
        ],
      }),
    );
    const [job] = await remotiveConnector.fetch();
    expect(job).toMatchObject({
      title: 'Backend Developer',
      company: { name: 'Globex' },
      technologies: ['node', 'typescript'],
      location: 'Europe',
      modality: 'remote',
      originalUrl: 'https://remotive.com/remote-jobs/software-dev/backend-1',
    });
  });
});

describe('HN Who is hiring', () => {
  it('interpreta la primera línea «Empresa | Puesto | Lugar | REMOTE»', () => {
    const job = parseHnJob({
      objectID: '123',
      comment_text: 'Acme Corp | Senior Backend Engineer | Madrid, Spain | REMOTE (EU) | https:&#x2F;&#x2F;acme.example<p>We use Go and Postgres.',
      created_at: '2026-11-02T16:00:00Z',
    });
    expect(job).toMatchObject({
      company: { name: 'Acme Corp' },
      title: 'Senior Backend Engineer',
      modality: 'remote',
      originalUrl: 'https://news.ycombinator.com/item?id=123',
    });
    expect(job?.description).toContain('Go and Postgres');
  });

  it('descarta comentarios que no son ofertas', () => {
    expect(parseHnJob({ objectID: '1', comment_text: 'Hey, are you still hiring?', created_at: '' })).toBeNull();
  });

  it('lee el hilo más reciente y solo los comentarios de primer nivel', async () => {
    const spy = fetchSpy()
      .mockResolvedValueOnce(
        json({ hits: [{ objectID: '999', title: 'Ask HN: Who is hiring? (November 2026)' }] }),
      )
      .mockResolvedValueOnce(
        json({
          hits: [
            { objectID: '1', parent_id: 999, comment_text: 'Acme | Dev | Remote', created_at: '2026-11-02T00:00:00Z' },
            { objectID: '2', parent_id: 1, comment_text: 'Globex | Dev | Remote', created_at: '2026-11-02T00:00:00Z' },
          ],
          nbPages: 1,
        }),
      );
    const jobs = await hnWhoIsHiringConnector.fetch();
    expect((spy.mock.calls[0][0] as string)).toContain('author_whoishiring');
    expect(jobs.map((j) => j.company.name)).toEqual(['Acme']);
  });
});

describe('Working Nomads', () => {
  it('lee el feed JSON público y normaliza', async () => {
    fetchSpy().mockResolvedValue(
      json([
        {
          url: 'https://www.workingnomads.com/job/go/2043539/',
          title: 'Senior React Developer',
          company_name: 'Initech',
          category_name: 'Development',
          tags: 'react,typescript',
          location: 'Europe',
          pub_date: '2026-11-23T04:14:27-05:00',
          description: '<p>React</p>',
        },
      ]),
    );
    const [job] = await workingNomadsConnector.fetch({ terms: ['react'] });
    expect(job).toMatchObject({
      title: 'Senior React Developer',
      company: { name: 'Initech' },
      technologies: ['react', 'typescript'],
      modality: 'remote',
      location: 'Europe',
      originalUrl: 'https://www.workingnomads.com/job/go/2043539/',
    });
  });
});
