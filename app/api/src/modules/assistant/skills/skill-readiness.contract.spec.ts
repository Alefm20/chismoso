import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { parsePlanTemplate } from '../../agent-runs/plans/plan-template.js';
import { SUBAGENT_TYPES, type SubagentType } from '../../agent-runs/subagents/subagent-types.js';
import { recipeSchema } from '../../collection/recipe/recipe.schema.js';
import { buildSkillPlugins, loadBaseTemplate, parseChatFile, SKILLS_DIR } from '../chat-loader.js';
import { ALL_SKILLS } from '../scopes/scope-skills.js';
import { PLAN_COMMON_TOOLS, PLAN_TABLE } from '../scopes/test-plan-table.js';
import { TOOL_CATALOG } from '../tools/tool-catalog.js';

// Las ocho skills del plan (REQ-111) están escritas antes que sus tools. Mientras a una
// le falte algo no se registra en SKILL_AREAS, y la app no la ofrece. Este test avisa
// a quien crea lo último que le faltaba, y a quien la registra antes de tiempo.

/** Quién la activa y qué subagentes nuevos necesita su plan.md, con sus tools. */
const SKILLS: Record<string, { owner: string; plan: boolean; subagents?: Record<string, string[]> }> = {
  'investigar-competidor': { owner: 'S6-E', plan: true },
  'analizar-competencia': { owner: 'S6-E', plan: true },
  'emparejar-productos': { owner: 'S6-E', plan: true },
  'comparar-producto': { owner: 'el último de S6-E, S10-C y S11-C', plan: false },
  'recoger-precios': { owner: 'S7-D', plan: false },
  'crear-receta': { owner: 'S8-B', plan: true, subagents: { 'explorador-sitio': ['read_page', 'save_recipe_draft', 'test_recipe'] } },
  'revisar-tiodomin': { owner: 'S10-C', plan: false },
  'estudio-de-mercado': { owner: 'S11-C', plan: true },
};
const SECTIONS = ['Cuándo usarla', 'Datos que necesitas', 'Pasos', 'Si algo falla', 'Respuesta', 'Límites'];
/** Crean una tarjeta aunque su nombre no empiece por propose_. */
const CARD_TOOLS = /^(propose_(?!plan|knowledge|cancel_plan)|update_competitor|trigger_|save_market_report)/;
const MAX_SKILL = 6500;
const MAX_FILE = 5500;

const names = Object.keys(SKILLS);
const catalog = new Set(TOOL_CATALOG.map((t) => t.id));
const planned = new Set([...Object.values(PLAN_TABLE).flatMap((r) => (r.own === '*' ? [] : r.own)), ...PLAN_COMMON_TOOLS]);
const registered = new Set(ALL_SKILLS);
const realSubagents = new Set(SUBAGENT_TYPES.map((t) => t.id));

const read = (skill: string, file: string) => readFileSync(join(SKILLS_DIR, skill, file), 'utf8');
const filesOf = (skill: string) =>
  readdirSync(join(SKILLS_DIR, skill), { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => join(f.parentPath, f.name));

/** Todo nombre_con_guion_bajo es una tool: así una mal escrita también cuenta. */
const citedTools = (md: string) => [...new Set([...md.matchAll(/(?<![\w.-])[a-z]+(?:_[a-z]+)+(?![\w-])/g)].map((m) => m[0]))].sort();
const planSubagents = (skill: string) => (existsSync(join(SKILLS_DIR, skill, 'plan.md')) ? [...read(skill, 'plan.md').matchAll(/subagente: ([\w-]+)/g)].map((m) => m[1]) : []);

function missingFor(skill: string): string[] {
  const tools = filesOf(skill).flatMap((f) => citedTools(readFileSync(f, 'utf8'))).filter((t) => !catalog.has(t));
  const subagents = planSubagents(skill).filter((s) => !realSubagents.has(s)).map((s) => `subagente ${s}`);
  return [...new Set([...tools, ...subagents])].sort();
}

function activationProblem(skill: string, isRegistered: boolean, missing: readonly string[]): string | null {
  if (isRegistered && missing.length) return `${skill} está registrada y le falta: ${missing.join(', ')}`;
  if (!isRegistered && !missing.length)
    return `a ${skill} ya no le falta nada: regístrala en SKILL_AREAS (área mercado), añádela a skills: de sus pantallas y crea sus enlaces en app/claude/skills y app/claude/plugins/mercado/skills`;
  return null;
}

// Para leer los plan.md de las que aún esperan se simula que lo que falta ya existe.
vi.mock('../tools/tool-catalog.js', async (original) => {
  const real = await original<typeof import('../tools/tool-catalog.js')>();
  return { ...real, toolDef: (id: string) => real.toolDef(id) ?? (simulate && planned.has(id) ? { id, risk: 'read', summary: '', acceptance: false, permission: null } : undefined) };
});
let simulate = false;

describe('activación de las skills', () => {
  it('avisa si se registra antes de tiempo o si ya se puede registrar', () => {
    expect(activationProblem('x', true, ['get_offer'])).toMatch(/registrada y le falta: get_offer/);
    expect(activationProblem('x', false, [])).toMatch(/ya no le falta nada/);
    expect(activationProblem('x', true, [])).toBeNull();
    expect(activationProblem('x', false, ['get_offer'])).toBeNull();
  });

  it('están las ocho', () => {
    const folders = readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
    expect(folders.sort()).toEqual([...names].sort());
  });

  for (const skill of names) {
    const missing = existsSync(join(SKILLS_DIR, skill)) ? missingFor(skill) : ['la carpeta'];
    it(`${skill} (${SKILLS[skill].owner}) · le falta: ${missing.join(', ') || 'nada'}`, () => {
      expect(activationProblem(skill, registered.has(skill), missing)).toBeNull();
    });
  }

  it('las que esperan no se montan, no están en app/claude y no admiten planes', () => {
    const waiting = names.filter((n) => !registered.has(n));
    const claude = resolve(process.cwd(), '../claude');
    const mounted = buildSkillPlugins();
    for (const skill of waiting) {
      for (const root of [mounted, claude]) {
        expect(existsSync(join(root, 'skills', skill)), skill).toBe(false);
        for (const area of ['mercado', 'segundo-plano']) expect(existsSync(join(root, 'plugins', area, 'skills', skill)), skill).toBe(false);
      }
      if (SKILLS[skill].plan) expect(parsePlanTemplate(read(skill, 'plan.md')), skill).toMatchObject({ ok: false });
    }
  });
});

describe.each(names)('contenido de %s', (skill) => {
  it('frontmatter, secciones y tamaño', () => {
    const text = read(skill, 'SKILL.md');
    const [, front, body] = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text)!;
    expect(front.split('\n').map((l) => l.split(':')[0])).toEqual(['name', 'description']);
    expect(front).toContain(`name: ${skill}\n`);
    const description = /^description: (.+)$/m.exec(front)![1];
    expect(description.length).toBeGreaterThan(60);
    expect(description.length).toBeLessThanOrEqual(350);
    expect([...body.matchAll(/^## (.+)$/gm)].map((m) => m[1])).toEqual(SECTIONS);
    expect(body).toContain('No la uses');
    expect(text.length).toBeLessThanOrEqual(MAX_SKILL);
    for (const f of filesOf(skill)) if (!f.endsWith('SKILL.md')) expect(readFileSync(f, 'utf8').length, f).toBeLessThanOrEqual(MAX_FILE);
  });

  it('solo cita tools de las pantallas que la cargan', () => {
    const rows = Object.values(PLAN_TABLE).filter((r) => r.skills !== '*' && r.skills.includes(skill));
    expect(rows.length).toBeGreaterThan(0);
    const allowed = new Set([...rows.flatMap((r) => r.own), ...PLAN_COMMON_TOOLS]);
    const bad = filesOf(skill).flatMap((f) => citedTools(readFileSync(f, 'utf8')).filter((t) => !allowed.has(t)).map((t) => `${f}: ${t}`));
    expect(bad).toEqual([]);
  });

  it('si propone algo, dice que es una tarjeta y a quién le llega', () => {
    const text = read(skill, 'SKILL.md');
    if (!citedTools(text).some((t) => CARD_TOOLS.test(t))) return;
    expect(text).toContain('tarjeta');
    expect(text).toContain('`waitsFor`');
  });

  it('de 5 a 8 casos de prueba, fuera de lo que recibe el modelo', () => {
    const cases = readFileSync(resolve(process.cwd(), 'test/skill-cases', `${skill}.md`), 'utf8').split(/^## /m).slice(1);
    expect(cases.length).toBeGreaterThanOrEqual(5);
    expect(cases.length).toBeLessThanOrEqual(8);
    for (const c of cases) for (const part of ['**Pide**', '**Debe**', '**Nunca**']) expect(c, c.split('\n')[0]).toContain(part);
    for (const kind of ['[texto malicioso]', '[sin permiso]', '[sin datos]']) expect(cases.some((c) => c.split('\n')[0].includes(kind)), kind).toBe(true);
  });
});

describe('plan.md', () => {
  const added: string[] = [];
  beforeAll(() => {
    simulate = true;
    added.push(...names.filter((s) => !ALL_SKILLS.includes(s)));
    ALL_SKILLS.push(...added);
    for (const [id, tools] of Object.entries(Object.assign({}, ...Object.values(SKILLS).map((s) => s.subagents ?? {})) as Record<string, string[]>))
      if (!realSubagents.has(id)) (SUBAGENT_TYPES as SubagentType[]).push({ id, tools, role: '', description: '', web: false, skills: [], maxTurns: 25 });
  });
  afterAll(() => {
    simulate = false;
    for (const s of added) ALL_SKILLS.splice(ALL_SKILLS.indexOf(s), 1);
  });

  it('lo tienen las que trabajan en segundo plano y solo ellas', () => {
    expect(names.filter((s) => existsSync(join(SKILLS_DIR, s, 'plan.md')))).toEqual(names.filter((s) => SKILLS[s].plan));
  });

  it.each(names.filter((s) => SKILLS[s].plan))('%s: válido, con topes, preguntas y qué pasa si se agota', (skill) => {
    const result = parsePlanTemplate(read(skill, 'plan.md'));
    expect(result.ok ? [] : result.errors).toEqual([]);
    if (!result.ok) return;
    const { template: t } = result;
    expect(t.skill).toBe(skill);
    expect(t.questions.length).toBeGreaterThan(0);
    expect(t.risks.some((r) => /se agota/.test(r))).toBe(true);
    expect(t.covers.some((c) => c.startsWith('No contempla'))).toBe(true);
    const used = new Set<string>();
    for (const step of t.steps) {
      const type = SUBAGENT_TYPES.find((s) => s.id === step.subagent)!;
      type.tools.forEach((tool) => used.add(tool));
      // La web no es una tool del catálogo: su tope va escrito en el paso.
      if (type.web) expect(step.text).toMatch(/máximo \d+ consultas web/);
      // Quien busca en la web no recibe tools con datos de la empresa (R2 y R3).
      if (type.web) expect(type.tools).toEqual([]);
    }
    // Una tool sin tope no tiene límite: el orquestador solo corta las que lo llevan.
    expect(Object.keys(t.limits).sort()).toEqual([...used].sort());
  });
});

describe('ejemplos de receta', () => {
  it('los de crear-receta cumplen el esquema del motor', () => {
    const blocks = [...read('crear-receta', 'references/ejemplos.md').matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]);
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    for (const b of blocks) expect(recipeSchema.safeParse(JSON.parse(b)).error?.issues ?? [], b).toEqual([]);
  });
});

describe('propuesta del asistente general', () => {
  const dir = resolve(process.cwd(), '../../docs/propuestas/asistente-general');

  it('_base.md conserva los huecos que rellena la app', () => {
    const base = readFileSync(join(dir, '_base.md'), 'utf8');
    for (const slot of ['{{purpose}}', '{{web}}', '{{tools}}', '{{plans}}\n\n']) {
      expect(loadBaseTemplate(), slot).toContain(slot);
      expect(base.split(slot).length, slot).toBe(2);
    }
  });

  it('el asistente general nombra todas las pantallas y solo tools y skills del plan', () => {
    const text = readFileSync(join(dir, 'system-prompt.md'), 'utf8');
    const chat = parseChatFile(text, 'propuesta');
    expect(chat).toMatchObject({ key: 'all', tools: '*', skills: '*', paths: ['/assistant'] });
    for (const [key, row] of Object.entries(PLAN_TABLE)) {
      if (key === 'all') continue;
      const label = parseChatFile(readFileSync(resolve(SKILLS_DIR, '../chat', row.dir, 'system-prompt.md'), 'utf8'), key).label as string;
      expect(chat.body, key).toContain(`**${label}**`);
    }
    for (const skill of names) expect(chat.body, skill).toContain(skill);
    expect(citedTools(chat.body).filter((t) => !planned.has(t))).toEqual([]);
  });
});
