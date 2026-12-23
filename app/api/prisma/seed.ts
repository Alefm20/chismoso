// Semilla repetible: todo por clave natural, se puede ejecutar las veces que haga
// falta. Uso: npm run db:seed, con el rol dueño de las tablas en DATABASE_URL.
// Con SEED_OWNER_EMAIL y SEED_OWNER_PASSWORD crea también a la persona inicial (el
// dueño). Sin ninguno de los dos carga lo demás: hasta crearlo, nadie puede entrar.
import 'dotenv/config';
import { randomBytes, scryptSync } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';

const prisma = new PrismaClient({
  adapter: new PrismaPg({
    connectionString: requireEnv('DATABASE_URL'),
  }),
});

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Falta la variable ${name} (ver .env.example)`);
  return value;
}

/** scrypt de node:crypto, formato `scrypt$N$r$p$salt$hash` (base64). */
function hashPassword(password: string): string {
  const N = 16384, r = 8, p = 1;
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 64, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

// ---------- Mercados (comparableUnit + attributeSchema en JSON Schema) ----------
// Atributos en snake_case; `x-comparable` es el atributo numérico del que
// sale la cantidad comparable del producto maestro (W, kWh, m, páginas…).
const MARKETS = [
  {
    key: 'energia', name: 'Energía', comparableUnit: 'USD/W',
    attributeSchema: {
      type: 'object',
      'x-comparable': 'potencia_w',
      properties: {
        potencia_w: { type: 'number', minimum: 0, title: 'Potencia (W)' },
        capacidad_kwh: { type: 'number', minimum: 0, title: 'Capacidad (kWh)' },
        voltaje_v: { type: 'number', minimum: 0, title: 'Voltaje (V)' },
        corriente_a: { type: 'number', minimum: 0, title: 'Corriente (A)' },
        tecnologia: { type: 'string', title: 'Tecnología' },
      },
    },
  },
  {
    key: 'materiales', name: 'Materiales eléctricos', comparableUnit: 'USD/m',
    attributeSchema: {
      type: 'object',
      'x-comparable': 'longitud_m',
      properties: {
        longitud_m: { type: 'number', minimum: 0, title: 'Longitud (m)' },
        seccion_mm2: { type: 'number', minimum: 0, title: 'Sección (mm²)' },
        corriente_a: { type: 'number', minimum: 0, title: 'Corriente (A)' },
        material: { type: 'string', title: 'Material' },
      },
    },
  },
  {
    key: 'instalaciones', name: 'Instalaciones', comparableUnit: 'USD/kW',
    attributeSchema: {
      type: 'object',
      'x-comparable': 'potencia_kw',
      properties: {
        potencia_kw: { type: 'number', minimum: 0, title: 'Potencia (kW)' },
        tipo: { type: 'string', title: 'Tipo' },
        incluye_baterias: { type: 'boolean', title: 'Incluye baterías' },
      },
    },
  },
  {
    key: 'toners', name: 'Tóners e impresión', comparableUnit: 'USD/página',
    attributeSchema: {
      type: 'object',
      'x-comparable': 'paginas',
      properties: {
        paginas: { type: 'integer', minimum: 0, title: 'Páginas' },
        color: { type: 'string', title: 'Color' },
        compatibles: { type: 'array', items: { type: 'string' }, title: 'Compatibles' },
      },
    },
  },
] as const;

// Árbol inicial por mercado: [nombre, slug, hijos?].
type CatNode = [name: string, slug: string, children?: CatNode[]];
const CATEGORIES: Record<string, CatNode[]> = {
  energia: [
    ['Paneles solares', 'paneles'],
    ['Inversores', 'inversores', [['Inversores híbridos', 'hibridos'], ['Inversores de red', 'red'], ['Microinversores', 'micro']]],
    ['Baterías', 'baterias', [['Litio (LiFePO4)', 'litio'], ['Plomo-ácido / gel', 'plomo']]],
    ['Controladores de carga', 'controladores'],
    ['Estaciones portátiles', 'estaciones'],
  ],
  materiales: [
    ['Cables', 'cables', [['Cable solar DC', 'solar-dc'], ['Cable AC', 'ac']]],
    ['Protecciones', 'protecciones', [['Breakers', 'breakers'], ['Fusibles', 'fusibles'], ['Protectores de sobretensión', 'spd']]],
    ['Estructuras de montaje', 'estructuras'],
    ['Conectores', 'conectores'],
  ],
  instalaciones: [
    ['Residencial', 'residencial'],
    ['Comercial', 'comercial'],
    ['Mantenimiento', 'mantenimiento'],
  ],
  toners: [
    ['Tóner láser', 'laser', [['Originales', 'originales'], ['Compatibles', 'compatibles']]],
    ['Cartuchos de tinta', 'tinta'],
    ['Tambores (drums)', 'drums'],
  ],
};

// ---------- Permisos recurso.acción ----------
const PERMISSIONS: { key: string; description: string; risk: 'BAJO' | 'MEDIO' | 'ALTO' }[] = [
  { key: 'empresa.ver', description: 'Ver los datos de la empresa', risk: 'BAJO' },
  { key: 'empresa.editar', description: 'Editar los datos de la empresa', risk: 'MEDIO' },
  { key: 'usuarios.ver', description: 'Ver usuarios del tenant', risk: 'BAJO' },
  { key: 'usuarios.gestionar', description: 'Invitar, desactivar y cambiar el rol de usuarios', risk: 'ALTO' },
  { key: 'roles.ver', description: 'Ver roles y permisos', risk: 'BAJO' },
  { key: 'roles.gestionar', description: 'Crear y editar roles', risk: 'ALTO' },
  { key: 'auditoria.ver', description: 'Consultar el registro de auditoría', risk: 'MEDIO' },
  { key: 'catalogo.ver', description: 'Ver el catálogo', risk: 'BAJO' },
  { key: 'catalogo.editar', description: 'Editar productos y SKU', risk: 'MEDIO' },
  { key: 'catalogo.maestro', description: 'Editar el catálogo maestro global (solo el tenant principal)', risk: 'ALTO' },
  { key: 'tasas.ver', description: 'Ver tasas de cambio', risk: 'BAJO' },
  { key: 'tasas.editar', description: 'Registrar tasas y elegir series', risk: 'MEDIO' },
  { key: 'competidores.ver', description: 'Ver competidores', risk: 'BAJO' },
  { key: 'competidores.editar', description: 'Editar competidores', risk: 'MEDIO' },
  { key: 'contactos.ver', description: 'Ver contactos cifrados de competidores (cada lectura se audita)', risk: 'ALTO' },
  { key: 'ofertas.ver', description: 'Ver ofertas del mercado', risk: 'BAJO' },
  { key: 'ofertas.editar', description: 'Corregir y emparejar ofertas', risk: 'MEDIO' },
  { key: 'canales.ver', description: 'Ver canales de recogida', risk: 'BAJO' },
  { key: 'canales.gestionar', description: 'Crear, pausar y archivar canales', risk: 'MEDIO' },
  { key: 'estrategias.ver', description: 'Ver estrategias de recogida', risk: 'BAJO' },
  { key: 'estrategias.aprobar', description: 'Aprobar y activar estrategias', risk: 'ALTO' },
  { key: 'ejecuciones.ver', description: 'Ver ejecuciones de recogida', risk: 'BAJO' },
  { key: 'ejecuciones.lanzar', description: 'Lanzar o cancelar ejecuciones', risk: 'MEDIO' },
  { key: 'tienda.ver', description: 'Ver la conexión con la tienda y la evolución de sus productos', risk: 'BAJO' },
  { key: 'tienda.configurar', description: 'Configurar la conexión con la tienda, leerla y unir productos', risk: 'MEDIO' },
  { key: 'estudio.ver', description: 'Ver el estudio de mercado y sus informes', risk: 'BAJO' },
  { key: 'avisos.ver', description: 'Ver los avisos y marcarlos como leídos', risk: 'BAJO' },
  { key: 'cerebro.ver', description: 'Ver y exportar la memoria de la empresa', risk: 'BAJO' },
  { key: 'cerebro.editar', description: 'Confirmar, corregir y reconstruir la memoria de la empresa', risk: 'MEDIO' },
  { key: 'ia.usar', description: 'Usar el asistente de IA', risk: 'BAJO' },
  { key: 'ia.aprobar', description: 'Aprobar propuestas de acción de la IA', risk: 'ALTO' },
  { key: 'ia.configurar', description: 'Configurar autonomía y presupuesto de IA', risk: 'ALTO' },
];

const ALL = PERMISSIONS.map((p) => p.key);
const READ_ONLY = ALL.filter((k) => k.endsWith('.ver') && k !== 'contactos.ver');
const TEMPLATE_ROLES: { key: string; name: string; permissions: string[] }[] = [
  { key: 'dueno', name: 'Dueño', permissions: ALL },
  {
    key: 'compras', name: 'Compras',
    permissions: [...READ_ONLY, 'catalogo.editar', 'tasas.editar', 'competidores.editar', 'contactos.ver', 'ofertas.editar', 'ia.usar'],
  },
  {
    key: 'ventas', name: 'Ventas',
    permissions: [...READ_ONLY, 'ofertas.editar', 'ia.usar'],
  },
  { key: 'solo-lectura', name: 'Solo lectura', permissions: READ_ONLY },
];

const RATE_SERIES = [
  { key: 'BCC', name: 'Banco Central de Cuba (oficial)' },
  { key: 'METROPOLITANO', name: 'Banco Metropolitano' },
  { key: 'ELTOQUE', name: 'elTOQUE (mercado informal)' },
  { key: 'MANUAL', name: 'Manual (introducida por el tenant)' },
];

// Tasas a CUP de elTOQUE. La de 925 es de mediados de noviembre, según el Excel de ofertas
// de tóner; se fecha el 2026-09-29, su anuncio más antiguo, para que cubra todos los suyos.
const RATES = [
  { from: 'USD', rate: '925', date: '2026-09-29' },
  { from: 'USD', rate: '970', date: '2026-12-23' },
  { from: 'EUR', rate: '1015', date: '2026-12-23' },
  { from: 'CAD', rate: '627.47', date: '2026-12-23' },
  { from: 'MXN', rate: '52.83', date: '2026-12-23' },
];

/** elTOQUE como tasa de mercado y sus tasas. Lo que ya exista, también archivado, no se toca. */
async function seedCurrency(tenantId: string) {
  const series = await prisma.exchangeRateSeries.findUniqueOrThrow({ where: { key: 'ELTOQUE' } });
  const audit = (action: string, entityType: string, entityId: string, after: object) => ({
    data: { tenantId, actorType: 'SYSTEM' as const, actorId: 'db:seed', origin: 'SISTEMA' as const, action, entityType, entityId, after },
  });
  for (const { from, rate, date } of RATES) {
    const key = { seriesId: series.id, from, to: 'CUP', date: new Date(`${date}T00:00:00.000Z`) };
    if (await prisma.exchangeRate.findUnique({ where: { seriesId_from_to_date: key } })) continue;
    await prisma.$transaction(async (tx) => {
      const { id } = await tx.exchangeRate.create({ data: { ...key, rate } });
      await tx.auditEvent.create(audit('tasas.crear', 'exchange_rate', id, { seriesKey: series.key, from, to: 'CUP', rate, date }));
    });
  }
  const usage = { tenantId, usage: 'MERCADO' as const };
  if (await prisma.tenantRateUsage.findUnique({ where: { tenantId_usage: usage } })) return;
  await prisma.$transaction(async (tx) => {
    const { id } = await tx.tenantRateUsage.create({ data: { ...usage, seriesId: series.id } });
    await tx.auditEvent.create(audit('tasas.uso', 'tenant_rate_usage', id, { usage: usage.usage, seriesKey: series.key }));
  });
}

/** Mercados y categorías que una persona ha cambiado en Catálogo: la semilla corre en cada arranque y no los pisa. */
async function changedByPeople(): Promise<Set<string>> {
  const events = await prisma.auditEvent.findMany({ where: { entityType: { in: ['market', 'category'] }, actorType: { not: 'SYSTEM' } }, select: { entityId: true }, distinct: ['entityId'] });
  return new Set(events.map((e) => e.entityId));
}

async function seedCategories(marketId: string, nodes: CatNode[], parent: { id: string; path: string } | null, marketKey: string, changed: Set<string>) {
  for (const [name, slug, children] of nodes) {
    const path = `${parent ? parent.path : marketKey}/${slug}`;
    const data = { name, marketId, parentId: parent?.id ?? null };
    const existing = await prisma.category.findUnique({ where: { path }, select: { id: true } });
    const cat = existing && changed.has(existing.id) ? existing : await prisma.category.upsert({ where: { path }, update: data, create: { ...data, path } });
    if (children) await seedCategories(marketId, children, { id: cat.id, path }, marketKey, changed);
  }
}

/** Con un dueño ya creado, otro correo crearía un segundo dueño: se para antes de escribir. */
async function assertSameOwner(email: string) {
  const owners = await prisma.membership.findMany({
    where: { tenant: { isPrincipal: true }, role: { tenantId: null, key: 'dueno' }, archivedAt: null },
    select: { user: { select: { email: true } } },
  });
  if (owners.length > 0 && !owners.some((o) => o.user.email.toLowerCase() === email)) {
    throw new Error('La empresa principal ya tiene dueño con otro correo: usa el suyo en SEED_OWNER_EMAIL o invita a la persona nueva desde la aplicación');
  }
}

/** Correo y contraseña del dueño, o null si no se ha puesto ninguno de los dos. */
async function readOwner() {
  const email = process.env.SEED_OWNER_EMAIL?.toLowerCase();
  const password = process.env.SEED_OWNER_PASSWORD;
  if (!email && !password) return null;
  if (!email || !password) throw new Error('SEED_OWNER_EMAIL y SEED_OWNER_PASSWORD van juntos: pon los dos o ninguno');
  // Los mismos límites que pone la API al elegir contraseña.
  if (password.length < 8 || password.length > 200) {
    throw new Error('SEED_OWNER_PASSWORD debe tener entre 8 y 200 caracteres');
  }
  await assertSameOwner(email);
  return { email, password };
}

async function main() {
  const ownerData = await readOwner();

  const changed = await changedByPeople();
  for (const m of MARKETS) {
    const existing = await prisma.market.findUnique({ where: { key: m.key }, select: { id: true } });
    const market =
      existing && changed.has(existing.id)
        ? existing
        : await prisma.market.upsert({
            where: { key: m.key },
            update: { name: m.name, comparableUnit: m.comparableUnit, attributeSchema: m.attributeSchema },
            create: { ...m },
          });
    await seedCategories(market.id, CATEGORIES[m.key], null, m.key, changed);
  }

  const permissionIds = new Map<string, string>();
  for (const p of PERMISSIONS) {
    const row = await prisma.permission.upsert({ where: { key: p.key }, update: p, create: p });
    permissionIds.set(p.key, row.id);
  }

  // Plantillas: tenantId nulo (no cabe en un upsert compuesto: findFirst + create/update).
  const roleIds = new Map<string, string>();
  for (const r of TEMPLATE_ROLES) {
    const existing = await prisma.role.findFirst({ where: { tenantId: null, key: r.key } });
    const role = existing
      ? await prisma.role.update({ where: { id: existing.id }, data: { name: r.name, isTemplate: true } })
      : await prisma.role.create({ data: { key: r.key, name: r.name, isTemplate: true } });
    roleIds.set(r.key, role.id);
    for (const key of r.permissions) {
      const permissionId = permissionIds.get(key)!;
      await prisma.rolePermission.upsert({
        where: { roleId_permissionId: { roleId: role.id, permissionId } },
        update: {},
        create: { roleId: role.id, permissionId },
      });
    }
  }

  for (const s of RATE_SERIES) {
    await prisma.exchangeRateSeries.upsert({ where: { key: s.key }, update: { name: s.name }, create: s });
  }

  // La crea la migración; se busca por is_principal porque su slug puede cambiar.
  const principal =
    (await prisma.tenant.findFirst({ where: { isPrincipal: true } })) ??
    (await prisma.tenant.create({ data: { name: 'Ingenius', slug: 'ingenius', isPrincipal: true, baseCurrency: 'USD' } }));
  await seedCurrency(principal.id);

  if (!ownerData) {
    console.log(`Semilla aplicada: empresa ${principal.slug}, sin dueño. Para crearlo, repítela con SEED_OWNER_EMAIL y SEED_OWNER_PASSWORD`);
    return;
  }

  // No se pisa la contraseña de un dueño ya creado (pudo cambiarla).
  const owner = await prisma.user.upsert({
    where: { email: ownerData.email },
    update: {},
    create: { email: ownerData.email, name: 'Dueño Ingenius', passwordHash: hashPassword(ownerData.password), status: 'ACTIVO' },
  });

  await prisma.membership.upsert({
    where: { userId_tenantId: { userId: owner.id, tenantId: principal.id } },
    update: {},
    create: { userId: owner.id, tenantId: principal.id, roleId: roleIds.get('dueno')!, status: 'ACTIVO' },
  });

  console.log(`Semilla aplicada: empresa ${principal.slug}`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
