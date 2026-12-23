import { TEST_SKILL, testSkillsSource } from './test-skills.js';
import { SCOPES, scopeDef, scopeViews } from './scope-registry.js';
import * as registry from './scope-registry.js';
import { SCOPE_KEYS } from './scope-keys.js';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { buildSkillPlugins } from '../chat-loader.js';
import { CHAT_SKILLS, skillView } from './scope-skills.js';
import { createAssistantSessionSchema } from '../assistant.schemas.js';
import { RETIRED_TOOLS } from './test-plan-table.js';

describe('scope registry', () => {
  it('define exactamente los ámbitos declarados', () => {
    expect(SCOPES.map((s) => s.key).sort()).toEqual([...SCOPE_KEYS].sort());
    for (const k of SCOPE_KEYS) expect(scopeDef(k).key).toBe(k);
  });

  it('cada ruta del dashboard pertenece a un solo ámbito', () => {
    const all = SCOPES.flatMap((s) => s.paths);
    expect(new Set(all).size).toBe(all.length);
    for (const p of all) expect(p).toMatch(/^\/([a-z-]+(\/[a-z-]+)*)?$/);
    expect(scopeDef('summary').paths).toEqual(['/']);
    expect(scopeDef('all').paths).toEqual(['/assistant']);
  });

  it('cada ámbito trae sugerencias para el chat flotante', () => {
    for (const s of SCOPES) expect(s.suggestions.length).toBeGreaterThanOrEqual(2);
  });

  it('la vista pública incluye los ids de tools de cada ámbito', () => {
    const views = scopeViews();
    const rates = views.find((v) => v.key === 'rates');
    expect(rates?.tools).toContain('knowledge_context');
    expect(rates?.tools).not.toContain('system_health');
    expect(views.find((v) => v.key === 'all')?.tools.length).toBeGreaterThan(rates!.tools.length);
  });

  it('reparte las skills por ámbito; `all` tiene todas las del chat', () => {
    expect(scopeDef('all').skills).toEqual(CHAT_SKILLS);
    // La de ejemplo no la declara ninguna pantalla.
    for (const k of SCOPE_KEYS.filter((x) => x !== 'all')) expect(scopeDef(k).skills).not.toContain(TEST_SKILL);
    expect(scopeDef('study').skills).toContain('estudio-de-mercado');
  });

  it('la vista pública da nombre y descripción (del SKILL.md) de cada skill', () => {
    const source = testSkillsSource();
    const root = buildSkillPlugins(source);
    expect(scopeViews(root).find((v) => v.key === 'all')!.skills).toContainEqual({ name: TEST_SKILL, description: `Descripción de ${TEST_SKILL}` });
    // Sin plugin configurado no hay skills que ofrecer.
    expect(scopeViews().find((v) => v.key === 'all')!.skills).toEqual([]);
    for (const d of [source, root]) rmSync(d, { recursive: true, force: true });
  });

  it('la descripción solo se lee del frontmatter, no del cuerpo', () => {
    const root = mkdtempSync(join(tmpdir(), 'skill-'));
    mkdirSync(join(root, 'skills', TEST_SKILL), { recursive: true });
    writeFileSync(join(root, 'skills', TEST_SKILL, 'SKILL.md'), '---\nname: x\n---\n\ndescription: texto del cuerpo\n');
    expect(skillView(root, TEST_SKILL).description).toBe('');
    rmSync(root, { recursive: true, force: true });
  });
});

describe('ámbito de una sesión guardada', () => {
  it('uno retirado o desconocido solo recibe la lista de lectura: sin web, sin propose_* y sin skills', () => {
    for (const old of ['profile', 'companies', 'retirada', '', 'constructor', 'ALL']) {
      const key = registry.sessionScope(old);
      expect(key, old).toBe(registry.RETIRED_SCOPE);
      const tools = registry.toolsForScope(key);
      expect(tools.map((t) => t.id).sort()).toEqual([...RETIRED_TOOLS].sort());
      expect(tools.every((t) => t.risk === 'read')).toBe(true);
      expect(registry.scopeDef(key).web).toBe(false);
      expect(registry.scopeSkills(key, true)).toEqual([]);
    }
    // Es menos de lo que tiene cualquier pantalla.
    const fewest = Math.min(...registry.SCOPES.map((s) => registry.toolsForScope(s.key).length));
    expect(RETIRED_TOOLS.length).toBeLessThan(fewest);
  });

  it('no es un ámbito visible: ni en SCOPE_KEYS, ni en la lista pública, ni se puede pedir', () => {
    expect(SCOPE_KEYS).toHaveLength(15);
    expect(SCOPE_KEYS).not.toContain(registry.RETIRED_SCOPE);
    expect(scopeViews().map((v) => v.key)).toEqual([...SCOPE_KEYS]);
    expect(createAssistantSessionSchema.safeParse({ scope: registry.RETIRED_SCOPE }).success).toBe(false);
  });

  // La migración que retira los ámbitos antiguos los deja en este valor.
  it('la migración usa el mismo nombre', () => {
    const sql = readFileSync(resolve(process.cwd(), 'prisma/migrations/20261223090000_retirar_dominio_empleo/migration.sql'), 'utf8');
    expect(/UPDATE "AssistantSession" SET "scope" = '([^']+)'/.exec(sql)?.[1]).toBe(registry.RETIRED_SCOPE);
  });

  it('los vigentes se respetan, también `all`', () => {
    for (const s of registry.SCOPES) expect(registry.sessionScope(s.key)).toBe(s.key);
  });
});
