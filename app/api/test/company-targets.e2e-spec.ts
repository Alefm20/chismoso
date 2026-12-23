import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';

// Integración contra Postgres real (DEC-028): base findwork_test.
// Módulo Empresas (DEC-042, slice S1): filtros, paginación, alta manual y
// PATCH de estado/relación de CompanyTarget, y PATCH de Company.
describe('Company targets (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());

  async function cleanup() {
    await prisma.auditEvent.deleteMany({
      where: { entityType: { in: ['Company', 'CompanyTarget'] } },
    });
    await prisma.opportunityAssessment.deleteMany({
      where: { companyTargetId: { not: null } },
    });
    await prisma.companyHiringSignal.deleteMany();
    await prisma.evidence.deleteMany({
      where: { entityType: 'CompanyTarget' },
    });
    await prisma.contactChannel.deleteMany();
    await prisma.companyTarget.deleteMany();
    await prisma.company.deleteMany({ where: { opportunities: { none: {} } } });
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    await cleanup();

    const acme = await prisma.company.create({
      data: {
        name: 'Acme Software',
        domain: 'acme-ct.example',
        industry: 'Software',
        country: 'España',
        city: 'Madrid',
        technologies: ['TypeScript', 'React'],
        description: 'Producto SaaS de facturación',
      },
    });
    const globex = await prisma.company.create({
      data: {
        name: 'Globex Agencia',
        domain: 'globex-ct.example',
        industry: 'Marketing',
        country: 'España',
        city: 'Valencia',
        technologies: ['PHP'],
      },
    });
    const initech = await prisma.company.create({
      data: {
        name: 'Initech',
        country: 'Portugal',
        city: 'Lisboa',
        technologies: ['Java'],
      },
    });
    await prisma.contactChannel.create({
      data: {
        companyId: acme.id,
        type: 'EMAIL',
        value: 'jobs@acme-ct.example',
      },
    });
    await prisma.companyHiringSignal.create({
      data: {
        companyId: acme.id,
        type: 'GROWTH',
        url: 'https://acme-ct.example/news',
        date: new Date(),
        excerpt: 'Contratando',
        confidence: 'HIGH',
      },
    });
    await prisma.companyTarget.createMany({
      data: [
        {
          companyId: acme.id,
          path: 'GOOGLE_MAPS',
          priority: 5,
          relationship: 'EMPLOYER',
          discoveredBy: 'GOOGLE_MAPS',
          fitScore: 80,
        },
        {
          companyId: globex.id,
          path: 'OSM',
          priority: 1,
          relationship: 'CLIENT',
          status: 'CONTACTED',
          discoveredBy: 'OSM',
          fitScore: 40,
        },
        {
          companyId: initech.id,
          path: 'MANUAL',
          priority: 3,
          relationship: 'BOTH',
          discoveredBy: 'MANUAL',
        },
      ],
    });
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  it('returns a paginated envelope with company, contacts and hiring signals included', async () => {
    const res = await http()
      .get('/company-targets')
      .set('x-client-key', webKey())
      .expect(200);
    expect(res.body.total).toBe(3);
    expect(res.body.page).toBe(1);
    expect(res.body.items).toHaveLength(3);
    const acme = res.body.items.find(
      (t: { company: { name: string } }) => t.company.name === 'Acme Software',
    );
    expect(acme.company.contacts).toHaveLength(1);
    expect(acme.company.hiringSignals).toHaveLength(1);
    // Orden por defecto: prioridad descendente.
    expect(res.body.items.map((t: { priority: number }) => t.priority)).toEqual(
      [5, 3, 1],
    );
  });

  it('filters by relationship, status, discoveredBy, path, country, city and industry', async () => {
    const cases: Array<[string, string[]]> = [
      ['relationship=CLIENT', ['Globex Agencia']],
      ['status=CONTACTED', ['Globex Agencia']],
      ['discoveredBy=MANUAL', ['Initech']],
      ['path=GOOGLE_MAPS', ['Acme Software']],
      ['country=portugal', ['Initech']],
      ['city=Madrid', ['Acme Software']],
      ['industry=software', ['Acme Software']],
      ['technologies=Java,PHP', ['Globex Agencia', 'Initech']],
      ['q=factur', ['Acme Software']],
      ['q=globex-ct', ['Globex Agencia']],
    ];
    for (const [qs, names] of cases) {
      const res = await http()
        .get(`/company-targets?${qs}&sort=name`)
        .set('x-client-key', webKey())
        .expect(200);
      expect(
        res.body.items.map(
          (t: { company: { name: string } }) => t.company.name,
        ),
        qs,
      ).toEqual(names);
    }
  });

  it('paginates with page and pageSize and rejects an oversized pageSize', async () => {
    const res = await http()
      .get('/company-targets?sort=name&page=2&pageSize=2')
      .set('x-client-key', webKey())
      .expect(200);
    expect(res.body.total).toBe(3);
    expect(res.body.pageSize).toBe(2);
    expect(
      res.body.items.map((t: { company: { name: string } }) => t.company.name),
    ).toEqual(['Initech']);

    await http()
      .get('/company-targets?pageSize=1000')
      .set('x-client-key', webKey())
      .expect(400);
  });

  it('sorts by score with unscored targets last', async () => {
    const res = await http()
      .get('/company-targets?sort=score')
      .set('x-client-key', webKey())
      .expect(200);
    expect(
      res.body.items.map((t: { company: { name: string } }) => t.company.name),
    ).toEqual(['Acme Software', 'Globex Agencia', 'Initech']);
  });

  // S7b: búsqueda amplia `search` (q conserva su semántica estrecha).
  it('search finds by industry, country, city, address, metro area and partial technology', async () => {
    const acme = await prisma.company.findFirstOrThrow({
      where: { name: 'Acme Software' },
    });
    await prisma.company.update({
      where: { id: acme.id },
      data: {
        address: 'Calle Alcalá 42',
        metroArea: 'CDMX',
        technologies: ['TypeScript', 'React Native'],
      },
    });
    try {
      const names = async (qs: string) => {
        const res = await http()
          .get(`/company-targets?${qs}&sort=name`)
          .set('x-client-key', webKey())
          .expect(200);
        return {
          total: res.body.total as number,
          names: res.body.items.map(
            (t: { company: { name: string } }) => t.company.name,
          ) as string[],
        };
      };
      const cases: Array<[string, string[]]> = [
        ['search=marketing', ['Globex Agencia']],
        ['search=portug', ['Initech']],
        ['search=valencia', ['Globex Agencia']],
        ['search=alcal%C3%A1', ['Acme Software']],
        ['search=cdmx', ['Acme Software']],
        ['search=react', ['Acme Software']],
        ['search=%20java%20', ['Initech']],
        ['search=factur', ['Acme Software']],
        ['search=espa%C3%B1a', ['Acme Software', 'Globex Agencia']],
        ['search=espa%C3%B1a&status=CONTACTED', ['Globex Agencia']],
      ];
      for (const [qs, expected] of cases) {
        const r = await names(qs);
        expect(r.names, qs).toEqual(expected);
        expect(r.total, qs).toBe(expected.length);
      }
      // Paginación: total del conjunto filtrado, items de la página.
      const p1 = await names('search=espa%C3%B1a&page=1&pageSize=1');
      expect(p1).toEqual({ total: 2, names: ['Acme Software'] });
      const p2 = await names('search=espa%C3%B1a&page=2&pageSize=1');
      expect(p2).toEqual({ total: 2, names: ['Globex Agencia'] });
      // Comodines literales.
      for (const s of ['%25', '_', '%25%25']) {
        const rr = await names(`search=${s}`);
        expect(rr, s).toEqual({ total: 0, names: [] });
      }
      // Regresión: q no busca por ciudad, sector ni zona.
      for (const q of ['valencia', 'marketing', 'cdmx']) {
        expect((await names(`q=${q}`)).total, q).toBe(0);
      }
      await http()
        .get(`/company-targets?search=${'a'.repeat(201)}`)
        .set('x-client-key', webKey())
        .expect(400);
    } finally {
      await prisma.company.update({
        where: { id: acme.id },
        data: {
          address: null,
          metroArea: null,
          technologies: ['TypeScript', 'React'],
        },
      });
    }
  });

  it('PATCH updates status and relationship and audits the change', async () => {
    const target = await prisma.companyTarget.findFirstOrThrow({
      where: { company: { name: 'Initech' } },
    });
    const res = await http()
      .patch(`/company-targets/${target.id}`)
      .set('x-client-key', webKey())
      .send({
        status: 'DISCARDED',
        relationship: 'CLIENT',
        priority: 9,
        reason: 'No encaja',
      })
      .expect(200);
    expect(res.body.status).toBe('DISCARDED');
    expect(res.body.relationship).toBe('CLIENT');
    expect(res.body.priority).toBe(9);

    const audit = await prisma.auditEvent.findFirst({
      where: { entityId: target.id, action: 'company_target.updated' },
    });
    expect(audit).not.toBeNull();

    await http()
      .patch(`/company-targets/${target.id}`)
      .set('x-client-key', webKey())
      .send({ status: 'UNKNOWN' })
      .expect(400);

    // priority acotada a 0-100 (S5 review).
    await http()
      .patch(`/company-targets/${target.id}`)
      .set('x-client-key', webKey())
      .send({ priority: 101 })
      .expect(400);
  });

  it('POST creates a manual target, reconciling the company by domain', async () => {
    const res = await http()
      .post('/company-targets')
      .set('x-client-key', webKey())
      .send({
        company: { name: 'Acme (otro nombre)', domain: 'acme-ct.example' },
        relationship: 'CLIENT',
      })
      .expect(201);
    const acme = await prisma.company.findUniqueOrThrow({
      where: { domain: 'acme-ct.example' },
    });
    expect(res.body.companyId).toBe(acme.id);
    expect(res.body.path).toBe('MANUAL');
    expect(res.body.discoveredBy).toBe('MANUAL');
    expect(res.body.relationship).toBe('CLIENT');
  });

  it('POST creates a manual target, reconciling the company by normalized name', async () => {
    const res = await http()
      .post('/company-targets')
      .set('x-client-key', webKey())
      .send({ company: { name: '  initech ' } })
      .expect(201);
    const initech = await prisma.company.findFirstOrThrow({
      where: { name: 'Initech' },
    });
    expect(res.body.companyId).toBe(initech.id);
  });

  it('POST creates a new company when nothing matches', async () => {
    const res = await http()
      .post('/company-targets')
      .set('x-client-key', webKey())
      .send({
        company: {
          name: 'Nueva SL',
          website: 'https://nueva.example',
          city: 'Bilbao',
        },
      })
      .expect(201);
    const company = await prisma.company.findUniqueOrThrow({
      where: { id: res.body.companyId },
    });
    expect(company.name).toBe('Nueva SL');
    expect(company.city).toBe('Bilbao');
  });

  it('POST still accepts an existing companyId (backwards compatible)', async () => {
    const globex = await prisma.company.findUniqueOrThrow({
      where: { domain: 'globex-ct.example' },
    });
    const res = await http()
      .post('/company-targets')
      .set('x-client-key', webKey())
      .send({ companyId: globex.id, path: 'WEB_PROSPECTING' })
      .expect(201);
    expect(res.body.companyId).toBe(globex.id);
    expect(res.body.path).toBe('WEB_PROSPECTING');

    await http()
      .post('/company-targets')
      .set('x-client-key', webKey())
      .send({})
      .expect(400);
  });

  it('PATCH /companies/:id updates the new company fields', async () => {
    const globex = await prisma.company.findUniqueOrThrow({
      where: { domain: 'globex-ct.example' },
    });
    const res = await http()
      .patch(`/companies/${globex.id}`)
      .set('x-client-key', webKey())
      .send({
        type: 'AGENCY',
        size: '11-50',
        technologies: ['PHP', 'Laravel'],
        lat: 39.47,
        lng: -0.37,
      })
      .expect(200);
    expect(res.body.type).toBe('AGENCY');
    expect(res.body.size).toBe('11-50');
    expect(res.body.technologies).toEqual(['PHP', 'Laravel']);

    await http()
      .patch(`/companies/${globex.id}`)
      .set('x-client-key', webKey())
      .send({ type: 'NOPE' })
      .expect(400);
  });

  // Revisión S1 (DEC-042): endurecimiento de filtros, validación y auditoría.
  it('treats % and _ in q literally instead of as wildcards', async () => {
    for (const q of ['%25', '_', '%25%25']) {
      const res = await http()
        .get(`/company-targets?q=${q}`)
        .set('x-client-key', webKey())
        .expect(200);
      expect(res.body.total, q).toBe(0);
    }
  });

  it('rejects overly long text filters and technology lists', async () => {
    const long = 'a'.repeat(201);
    for (const k of ['q', 'industry', 'country', 'city']) {
      await http()
        .get(`/company-targets?${k}=${long}`)
        .set('x-client-key', webKey())
        .expect(400);
    }
    const many = Array.from({ length: 51 }, (_, n) => `t${n}`).join(',');
    await http()
      .get(`/company-targets?technologies=${many}`)
      .set('x-client-key', webKey())
      .expect(400);
  });

  it('filters technologies case-insensitively', async () => {
    const res = await http()
      .get('/company-targets?technologies=typescript&sort=name')
      .set('x-client-key', webKey())
      .expect(200);
    expect(
      res.body.items.map((t: { company: { name: string } }) => t.company.name),
    ).toContain('Acme Software');
  });

  it('rejects companyId and company at the same time', async () => {
    const globex = await prisma.company.findUniqueOrThrow({
      where: { domain: 'globex-ct.example' },
    });
    await http()
      .post('/company-targets')
      .set('x-client-key', webKey())
      .send({ companyId: globex.id, company: { name: 'Globex' } })
      .expect(400);
  });

  it('POST audits the final fitScore from the auto-assessment', async () => {
    const hadConfig = await prisma.scoringConfig.findFirst({
      where: { active: true },
    });
    if (!hadConfig) {
      await http()
        .post('/scoring-config')
        .set('x-client-key', webKey())
        .send({
          criteria: [{ key: 'hiring_signals', label: 'Señales', weight: 1 }],
        })
        .expect(201);
    }
    const res = await http()
      .post('/company-targets')
      .set('x-client-key', webKey())
      .send({ company: { name: 'Auditada SL' } })
      .expect(201);
    const events = await prisma.auditEvent.findMany({
      where: { entityId: res.body.id, entityType: 'CompanyTarget' },
      orderBy: { occurredAt: 'asc' },
    });
    if (!hadConfig) {
      await prisma.opportunityAssessment.deleteMany({
        where: { companyTargetId: res.body.id },
      });
      await prisma.scoringConfig.deleteMany();
    }
    expect(typeof res.body.fitScore).toBe('number');
    const last = events.at(-1)!.after as { fitScore?: number | null };
    expect(last.fitScore ?? null).toBe(res.body.fitScore ?? null);
  });

  it('PATCH /company-targets clears reason with null, rejects an empty body and skips audit when nothing changes', async () => {
    const target = await prisma.companyTarget.findFirstOrThrow({
      where: { company: { name: 'Acme Software' }, path: 'GOOGLE_MAPS' },
    });
    await prisma.companyTarget.update({
      where: { id: target.id },
      data: { reason: 'algo' },
    });
    const res = await http()
      .patch(`/company-targets/${target.id}`)
      .set('x-client-key', webKey())
      .send({ reason: null })
      .expect(200);
    expect(res.body.reason).toBeNull();

    await http()
      .patch(`/company-targets/${target.id}`)
      .set('x-client-key', webKey())
      .send({})
      .expect(400);

    const count = () =>
      prisma.auditEvent.count({
        where: { entityId: target.id, action: 'company_target.updated' },
      });
    const before = await count();
    await http()
      .patch(`/company-targets/${target.id}`)
      .set('x-client-key', webKey())
      .send({ reason: null })
      .expect(200);
    expect(await count()).toBe(before);
  });

  it('PATCH /companies/:id audits, clears fields with null, validates limits and URL schemes', async () => {
    const acme = await prisma.company.findUniqueOrThrow({
      where: { domain: 'acme-ct.example' },
    });
    const res = await http()
      .patch(`/companies/${acme.id}`)
      .set('x-client-key', webKey())
      .send({
        description: null,
        city: null,
        technologies: [' TypeScript ', 'typescript', 'Go'],
        website: 'https://acme-ct.example',
      })
      .expect(200);
    expect(res.body.description).toBeNull();
    expect(res.body.city).toBeNull();
    expect(res.body.technologies).toEqual(['TypeScript', 'Go']);
    const audit = await prisma.auditEvent.findFirst({
      where: { entityId: acme.id, action: 'company.updated' },
    });
    expect(audit).not.toBeNull();

    const count = () =>
      prisma.auditEvent.count({
        where: { entityId: acme.id, action: 'company.updated' },
      });
    const n = await count();
    await http()
      .patch(`/companies/${acme.id}`)
      .set('x-client-key', webKey())
      .send({ city: null })
      .expect(200);
    expect(await count()).toBe(n);

    const bad: Record<string, unknown>[] = [
      {},
      { website: 'javascript:alert(1)' },
      { linkedinUrl: 'ftp://linkedin.com/x' },
      { description: 'x'.repeat(5001) },
      { address: 'x'.repeat(501) },
      { technologies: Array.from({ length: 51 }, (_, n) => `t${n}`) },
      { technologies: ['x'.repeat(61)] },
      { name: null },
    ];
    for (const body of bad) {
      await http()
        .patch(`/companies/${acme.id}`)
        .set('x-client-key', webKey())
        .send(body)
        .expect(400);
    }
    // Restaura para no afectar a otros tests.
    await prisma.company.update({
      where: { id: acme.id },
      data: {
        city: 'Madrid',
        description: 'Producto SaaS de facturación',
        technologies: ['TypeScript', 'React'],
      },
    });
  });
  describe('GET /company-targets/map', () => {
    type Pt = { name: string };
    const get = (qs = '') =>
      http().get(`/company-targets/map${qs}`).set('x-client-key', webKey());

    // Fixtures propias: los tests anteriores crean y modifican targets.
    beforeAll(async () => {
      await cleanup();
      const acme = await prisma.company.create({
        data: {
          name: 'Acme Software',
          domain: 'acme-ct.example',
          industry: 'Software',
          country: 'España',
          city: 'Madrid',
          technologies: ['TypeScript'],
          lat: 40.4,
          lng: -3.7,
        },
      });
      const globex = await prisma.company.create({
        data: {
          name: 'Globex Agencia',
          domain: 'globex-ct.example',
          industry: 'Marketing',
          country: 'España',
          city: 'Valencia',
          technologies: ['PHP'],
          lat: 39.47,
          lng: -0.37,
        },
      });
      const initech = await prisma.company.create({
        data: { name: 'Initech', country: 'Portugal', city: 'Lisboa' },
      });
      await prisma.contactChannel.create({
        data: {
          companyId: acme.id,
          type: 'EMAIL',
          value: 'jobs@acme-ct.example',
        },
      });
      await prisma.companyHiringSignal.create({
        data: {
          companyId: acme.id,
          type: 'GROWTH',
          url: 'https://acme-ct.example/news',
          date: new Date(),
          excerpt: 'Contratando',
          confidence: 'HIGH',
        },
      });
      await prisma.companyTarget.createMany({
        data: [
          {
            companyId: acme.id,
            path: 'GOOGLE_MAPS',
            priority: 5,
            relationship: 'EMPLOYER',
            discoveredBy: 'GOOGLE_MAPS',
            fitScore: 80,
          },
          {
            companyId: globex.id,
            path: 'OSM',
            priority: 1,
            relationship: 'CLIENT',
            status: 'CONTACTED',
            discoveredBy: 'OSM',
            fitScore: 40,
          },
          {
            companyId: initech.id,
            path: 'MANUAL',
            priority: 3,
            relationship: 'BOTH',
            discoveredBy: 'MANUAL',
          },
        ],
      });
    });

    it('returns light points, the unlocated count and facets', async () => {
      const res = await get().expect(200);
      expect(res.body.total).toBe(3);
      expect(res.body.withoutLocation).toBe(1);
      expect(res.body.truncated).toBe(false);
      expect(res.body.items.map((p: Pt) => p.name)).toEqual([
        'Acme Software',
        'Globex Agencia',
      ]);
      const acme = res.body.items[0];
      expect(acme).toMatchObject({
        lat: 40.4,
        lng: -3.7,
        score: 80,
        contactsCount: 1,
        signalsCount: 1,
        hasEmail: true,
      });
      expect(acme.contacts).toBeUndefined();
      expect(res.body.facets.status).toEqual(
        expect.arrayContaining([
          { value: 'NEW', count: 2 },
          { value: 'CONTACTED', count: 1 },
        ]),
      );
    });

    it('accepts multi-value enums and keeps sibling facet counts', async () => {
      const res = await get('?status=CONTACTED,RESEARCHED').expect(200);
      expect(res.body.items.map((p: Pt) => p.name)).toEqual(['Globex Agencia']);
      expect(res.body.total).toBe(1);
      // La faceta de estado ignora su propio filtro: NEW sigue visible.
      expect(res.body.facets.status).toEqual(
        expect.arrayContaining([{ value: 'NEW', count: 2 }]),
      );
    });

    it('filters by bbox, score range and signals/contacts flags', async () => {
      const madrid = await get('?bbox=-4.5,39.5,-3,41').expect(200);
      expect(madrid.body.items.map((p: Pt) => p.name)).toEqual([
        'Acme Software',
      ]);
      expect(madrid.body.inView).toBe(1);
      expect(madrid.body.total).toBe(3);

      const score = await get('?scoreMin=50').expect(200);
      expect(score.body.items.map((p: Pt) => p.name)).toEqual([
        'Acme Software',
      ]);

      const signals = await get('?hasSignals=true').expect(200);
      expect(signals.body.items.map((p: Pt) => p.name)).toEqual([
        'Acme Software',
      ]);
      const noContacts = await get('?hasContacts=false').expect(200);
      expect(noContacts.body.items.map((p: Pt) => p.name)).toEqual([
        'Globex Agencia',
      ]);
    });

    it('applies the shared text filters and rejects invalid params', async () => {
      const res = await get('?city=valencia&technologies=php').expect(200);
      expect(res.body.items.map((p: Pt) => p.name)).toEqual(['Globex Agencia']);
      await get('?bbox=1,2,3').expect(400);
      await get('?status=NOPE').expect(400);
      await get('?scoreMin=80&scoreMax=10').expect(400);
    });
  });

  it('GET /company-targets/:id returns the target with contacts, signals and score', async () => {
    const target = await prisma.companyTarget.findFirstOrThrow({
      where: { company: { name: 'Acme Software' } },
    });
    const res = await http()
      .get(`/company-targets/${target.id}`)
      .set('x-client-key', webKey())
      .expect(200);
    expect(res.body.score).toBe(80);
    expect(res.body.company.contacts).toHaveLength(1);
    expect(res.body.company.hiringSignals).toHaveLength(1);
  });

  describe('prospect research (S3)', () => {
    const pluginKey = () => process.env.PLUGIN_CLIENT_KEY as string;
    const breakdown = {
      services: 25,
      need: 20,
      economic: 10,
      contact: 10,
      external: 10,
      location: 10,
    };

    it('POST stores research, evidence and sourced contacts in one go; fitScore is computed by the server', async () => {
      const res = await http()
        .post('/company-targets')
        .set('x-client-key', pluginKey())
        .send({
          company: { name: 'Prospecto CDMX', domain: 'prospecto-cdmx.example' },
          relationship: 'CLIENT',
          path: 'ASSISTANT',
          discoveredBy: 'ASSISTANT',
          fitScore: 3,
          scoreBreakdown: breakdown,
          need: 'Web sin reservas online',
          needKind: 'DEMONSTRATED',
          offer: 'Sistema de reservas',
          fitRationale: 'Experiencia en reservas',
          confidence: 'HIGH',
          district: 'Coyoacán',
          metroArea: 'CDMX',
          evidence: [
            {
              url: 'https://prospecto-cdmx.example/contacto',
              excerpt: 'Reserva llamando por teléfono',
              type: 'FACT',
            },
          ],
          contacts: [
            {
              type: 'EMAIL',
              value: 'hola@prospecto-cdmx.example',
              personName: 'Ana',
              role: 'Directora',
              sourceUrl: 'https://prospecto-cdmx.example/contacto',
            },
          ],
        })
        .expect(201);
      expect(res.body.fitScore).toBe(85);
      expect(res.body.researchedAt).toBeTruthy();
      // S4: el agente necesita los ids para prepare_outreach_email.
      expect(res.body.evidence).toEqual([
        { id: expect.any(String), url: 'https://prospecto-cdmx.example/contacto', type: 'FACT' },
      ]);
      expect(res.body.contacts).toEqual([
        { id: expect.any(String), type: 'EMAIL', value: 'hola@prospecto-cdmx.example', personName: 'Ana', role: 'Directora' },
      ]);
      const company = await prisma.company.findUniqueOrThrow({
        where: { id: res.body.companyId },
      });
      expect(company.district).toBe('Coyoacán');
      expect(company.metroArea).toBe('CDMX');
      const evidence = await prisma.evidence.findMany({
        where: { entityType: 'CompanyTarget', entityId: res.body.id },
      });
      expect(evidence).toHaveLength(1);
      const contacts = await prisma.contactChannel.findMany({
        where: { companyId: res.body.companyId },
      });
      expect(contacts).toHaveLength(1);
      expect(contacts[0].sourceUrl).toBe(
        'https://prospecto-cdmx.example/contacto',
      );

      const detail = await http()
        .get(`/company-targets/${res.body.id}`)
        .set('x-client-key', webKey())
        .expect(200);
      expect(detail.body.classification).toBe('Prioritario');
      expect(detail.body.score).toBe(85);
      expect(detail.body.evidence).toHaveLength(1);
    });

    it('rejects scores above the criterion maximum and contacts without sourceUrl', async () => {
      await http()
        .post('/company-targets')
        .set('x-client-key', pluginKey())
        .send({
          company: { name: 'Prospecto Malo' },
          scoreBreakdown: { ...breakdown, location: 11 },
        })
        .expect(400);
      await http()
        .post('/company-targets')
        .set('x-client-key', pluginKey())
        .send({
          company: { name: 'Prospecto Malo' },
          contacts: [{ type: 'EMAIL', value: 'x@malo.example' }],
        })
        .expect(400);
      expect(
        await prisma.company.count({ where: { name: 'Prospecto Malo' } }),
      ).toBe(0);
    });

    it('PATCH /:id/research adds evidence and contacts without duplicating values, rescores and audits', async () => {
      const target = await prisma.companyTarget.findFirstOrThrow({
        where: { company: { name: 'Prospecto CDMX' } },
      });
      const res = await http()
        .patch(`/company-targets/${target.id}/research`)
        .set('x-client-key', pluginKey())
        .send({
          scoreBreakdown: { ...breakdown, need: 5 },
          needKind: 'INFERRED',
          metroArea: 'ZM',
          evidence: [
            {
              url: 'https://prospecto-cdmx.example/blog',
              excerpt: 'Abrimos sucursal',
              type: 'INFERENCE',
            },
          ],
          contacts: [
            {
              type: 'EMAIL',
              value: 'HOLA@prospecto-cdmx.example',
              sourceUrl: 'https://prospecto-cdmx.example/contacto',
            },
            {
              type: 'FORM',
              value: 'https://prospecto-cdmx.example/form',
              sourceUrl: 'https://prospecto-cdmx.example/contacto',
            },
          ],
        })
        .expect(200);
      // R1: location la calcula el servidor desde metroArea (ZM = 7).
      expect(res.body.fitScore).toBe(67);
      expect(res.body.needKind).toBe('INFERRED');
      // S4: devuelve los ids de toda la evidencia y los contactos del target (nuevos y existentes).
      expect(res.body.evidence).toHaveLength(2);
      expect(res.body.evidence[0]).toEqual({ id: expect.any(String), url: expect.any(String), type: expect.any(String) });
      expect(res.body.contacts.map((c: { type: string }) => c.type).sort()).toEqual(['EMAIL', 'FORM']);
      expect(res.body.contacts[0]).toHaveProperty('id');
      expect(
        await prisma.contactChannel.count({
          where: { companyId: target.companyId },
        }),
      ).toBe(2);
      expect(
        await prisma.evidence.count({
          where: { entityType: 'CompanyTarget', entityId: target.id },
        }),
      ).toBe(2);
      const audit = await prisma.auditEvent.findFirst({
        where: { entityId: target.id, action: 'company_target.researched' },
      });
      expect(audit?.actorType).toBe('AGENT');

      const list = await http()
        .get('/company-targets?classification=Potencial&metroArea=ZM')
        .set('x-client-key', webKey())
        .expect(200);
      expect(list.body.items.map((t: { id: string }) => t.id)).toEqual([
        target.id,
      ]);
      expect(list.body.items[0].classification).toBe('Potencial');
      // La evidencia solo va en el detalle, no en la lista.
      expect(list.body.items[0]).not.toHaveProperty('evidence');

      await http()
        .patch(`/company-targets/${target.id}/research`)
        .set('x-client-key', pluginKey())
        .send({})
        .expect(400);
    });

    it('R1: normalizes objective criteria, stores the rationale, dedupes evidence and derives certainty', async () => {
      const url = 'https://rubrica.example/cursos';
      const res = await http()
        .post('/company-targets')
        .set('x-client-key', pluginKey())
        .send({
          company: { name: 'Rubrica R1', domain: 'rubrica.example' },
          relationship: 'CLIENT',
          scoreBreakdown: { services: 16, need: 20, economic: 5, contact: 9, external: 5, location: 9 },
          scoreRationale: { services: { reason: 'Ofrece cursos de inglés', evidenceUrls: [url] } },
          needKind: 'INFERRED',
          metroArea: 'CDMX',
          evidence: [
            { url, excerpt: 'Cursos de inglés', type: 'FACT' },
            { url: `${url}/`, excerpt: ' Cursos de inglés ', type: 'FACT' },
          ],
          contacts: [{ type: 'FORM', value: 'https://rubrica.example/form', sourceUrl: url }],
        })
        .expect(201);
      // need INFERRED -> 12, contact FORM -> 7, location CDMX -> 10.
      expect(res.body.scoreBreakdown).toEqual({ services: 16, need: 12, economic: 5, contact: 7, external: 5, location: 10 });
      expect(res.body.fitScore).toBe(55);
      expect(res.body.scoreRationale).toEqual({
        services: { reason: 'Ofrece cursos de inglés', evidenceUrls: [url] },
        need: expect.objectContaining({ modelValue: 20, serverReason: expect.stringMatching(/el modelo dio 20/) }),
        contact: expect.objectContaining({ modelValue: 9, serverReason: expect.stringMatching(/formulario/) }),
        location: expect.objectContaining({ modelValue: 9 }),
      });
      // P6: misma url normalizada y mismo excerpt -> una sola evidencia.
      expect(res.body.evidence).toHaveLength(1);
      expect(res.body.certainty).toBe('INSUFFICIENT_INFO');

      // Otra FACT distinta + misma repetida: certeza sube; sin duplicar.
      const r2 = await http()
        .patch(`/company-targets/${res.body.id}/research`)
        .set('x-client-key', pluginKey())
        .send({
          needKind: 'DEMONSTRATED',
          evidence: [
            { url, excerpt: 'Cursos de inglés', type: 'FACT' },
            { url: 'https://rubrica.example/blog', excerpt: 'Buscamos profesor', type: 'FACT' },
          ],
        })
        .expect(200);
      expect(r2.body.evidence).toHaveLength(2);
      expect(r2.body.certainty).toBe('COMPANY_WITH_SIGNALS');
      const derived = await prisma.auditEvent.findFirst({
        where: { entityId: res.body.id, action: 'company_target.certainty_derived' },
      });
      expect(derived).toMatchObject({ actorType: 'SYSTEM', before: { certainty: 'INSUFFICIENT_INFO' }, after: { certainty: 'COMPANY_WITH_SIGNALS' } });

      // Nunca baja ni pisa un valor fijado.
      await http()
        .patch(`/company-targets/${res.body.id}`)
        .set('x-client-key', webKey())
        .send({ certainty: 'RELEVANT_NOT_CONFIRMED' })
        .expect(200);
      const r3 = await http()
        .patch(`/company-targets/${res.body.id}/research`)
        .set('x-client-key', pluginKey())
        .send({ evidence: [{ url: 'https://rubrica.example/x', excerpt: 'Otra', type: 'FACT' }] })
        .expect(200);
      expect(r3.body.certainty).toBe('RELEVANT_NOT_CONFIRMED');

      const detail = await http().get(`/company-targets/${res.body.id}`).set('x-client-key', webKey()).expect(200);
      expect(detail.body.scoreRationale.services.reason).toBe('Ofrece cursos de inglés');
      const list = await http().get('/company-targets?q=Rubrica').set('x-client-key', webKey()).expect(200);
      expect(list.body.items[0].scoreRationale.need.modelValue).toBe(20);

      await http()
        .patch(`/company-targets/${res.body.id}/research`)
        .set('x-client-key', pluginKey())
        .send({ scoreRationale: { services: { reason: 'x', evidenceUrls: ['ftp://no'] } } })
        .expect(400);
    });

    it('applies the same score rule in detail, classification filter, sort and map', async () => {
      const config = await prisma.scoringConfig.create({
        data: { criteria: [], active: false },
      });
      const plain = await prisma.company.create({
        data: { name: 'Regla Sin Desglose', lat: 19.4, lng: -99.1 },
      });
      const scored = await prisma.company.create({
        data: { name: 'Regla Con Desglose', lat: 19.4, lng: -99.1 },
      });
      const a = await prisma.companyTarget.create({
        data: { companyId: plain.id, path: 'MANUAL' },
      });
      const b = await prisma.companyTarget.create({
        data: {
          companyId: scored.id,
          path: 'ASSISTANT',
          fitScore: 60,
          scoreBreakdown: {
            services: 20,
            need: 10,
            economic: 10,
            contact: 10,
            external: 5,
            location: 5,
          },
        },
      });
      for (const t of [a, b])
        await prisma.opportunityAssessment.create({
          data: {
            targetType: 'COMPANY_TARGET',
            companyTargetId: t.id,
            scoringConfigId: config.id,
            score: 90,
            breakdown: {},
          },
        });
      try {
        const get = async (id: string) =>
          (
            await http()
              .get(`/company-targets/${id}`)
              .set('x-client-key', webKey())
              .expect(200)
          ).body;
        expect((await get(a.id)).classification).toBe('Prioritario');
        expect((await get(b.id)).classification).toBe('Potencial');
        expect((await get(b.id)).score).toBe(60);

        const ids = async (qs: string) =>
          (
            await http()
              .get(`/company-targets?q=Regla&${qs}`)
              .set('x-client-key', webKey())
              .expect(200)
          ).body.items.map((t: { id: string }) => t.id);
        expect(await ids('classification=Prioritario')).toEqual([a.id]);
        expect(await ids('classification=Potencial')).toEqual([b.id]);
        expect(await ids('sort=score')).toEqual([a.id, b.id]);

        const map = await http()
          .get('/company-targets/map?q=Regla')
          .set('x-client-key', webKey())
          .expect(200);
        const scoreOf = (id: string) =>
          map.body.items.find((p: { id: string }) => p.id === id).score;
        expect(scoreOf(a.id)).toBe(90);
        expect(scoreOf(b.id)).toBe(60);
      } finally {
        await prisma.opportunityAssessment.deleteMany({
          where: { scoringConfigId: config.id },
        });
        await prisma.scoringConfig.delete({ where: { id: config.id } });
      }
    });
  
    describe('R1 review', () => {
      const create = async (name: string, extra: Record<string, unknown> = {}) =>
        (
          await http()
            .post('/company-targets')
            .set('x-client-key', pluginKey())
            .send({
              company: { name, domain: `${name.toLowerCase().replace(/\s+/g, '-')}.example` },
              relationship: 'CLIENT',
              scoreBreakdown: { services: 16, need: 20, economic: 5, contact: 0, external: 5, location: 10 },
              needKind: 'INFERRED',
              metroArea: 'CDMX',
              ...extra,
            })
            .expect(201)
        ).body;

      it('renormalizes the stored breakdown when needKind goes INFERRED -> DEMONSTRATED without a new breakdown', async () => {
        const t = await create('Review Need');
        expect(t.scoreBreakdown.need).toBe(12);
        const res = await http()
          .patch(`/company-targets/${t.id}/research`)
          .set('x-client-key', pluginKey())
          .send({ needKind: 'DEMONSTRATED', evidence: [{ url: 'https://review-need.example/a', excerpt: 'Necesitan web', type: 'FACT' }] })
          .expect(200);
        expect(res.body.scoreBreakdown.need).toBe(20);
        expect(res.body.fitScore).toBe(t.fitScore + 8);
      });

      it('merges a rationale sent alone with the stored one, per criterion', async () => {
        const t = await create('Review Merge', { scoreRationale: { services: { reason: 'Cursos', evidenceUrls: [] } } });
        const res = await http()
          .patch(`/company-targets/${t.id}/research`)
          .set('x-client-key', pluginKey())
          .send({ scoreRationale: { need: { reason: 'Nuevo motivo', evidenceUrls: ['https://review-merge.example/n'] } } })
          .expect(200);
        expect(res.body.scoreRationale.services).toEqual({ reason: 'Cursos', evidenceUrls: [] });
        expect(res.body.scoreRationale.need).toMatchObject({ reason: 'Nuevo motivo', evidenceUrls: ['https://review-merge.example/n'], modelValue: 20 });
      });

      it('does not raise a certainty that a person set by hand', async () => {
        const t = await create('Review Manual');
        await http().patch(`/company-targets/${t.id}`).set('x-client-key', webKey()).send({ certainty: 'RELEVANT_NOT_CONFIRMED' }).expect(200);
        await http().patch(`/company-targets/${t.id}`).set('x-client-key', webKey()).send({ certainty: 'INSUFFICIENT_INFO' }).expect(200);
        const res = await http()
          .patch(`/company-targets/${t.id}/research`)
          .set('x-client-key', pluginKey())
          .send({
            evidence: [
              { url: 'https://review-manual.example/a', excerpt: 'Uno', type: 'FACT' },
              { url: 'https://review-manual.example/b', excerpt: 'Dos', type: 'FACT' },
            ],
          })
          .expect(200);
        expect(res.body.certainty).toBe('INSUFFICIENT_INFO');
      });
    });
  });
});
