import { ALL_SKILLS, type SkillName } from '../../assistant/scopes/scope-skills.js';
import { toolDef } from '../../assistant/tools/tool-catalog.js';
import { subagentType } from '../subagents/subagent-types.js';

// Formato de plan.md por skill. Frontmatter (`skill`, `title`) y secciones en este orden.
// Paso: `N. Texto | subagente: <id> | ola: N | depende: 1,2` (ola y depende opcionales).
export const MAX_STEPS_PER_WAVE = 2; // límite de concurrencia decidido

export const PLAN_SECTIONS = ['Preguntas', 'Pasos', 'Límites', 'Presupuesto', 'Riesgos', 'Este plan contempla'] as const;

export interface PlanStep {
  n: number;
  text: string;
  subagent: string;
  wave: number;
  dependsOn: number[];
}

export interface PlanTemplate {
  skill: SkillName;
  title: string;
  questions: string[];
  steps: PlanStep[];
  limits: Record<string, number>;
  budget: { maxClaudeCalls: number; maxTurnsPerStep: number; maxMinutes: number };
  risks: string[];
  covers: string[];
}

export type PlanTemplateResult = { ok: true; template: PlanTemplate } | { ok: false; errors: string[] };

const bullets = (body: string) =>
  body.split(/\r?\n/).map((l) => /^\s*[-*]\s+(.*\S)\s*$/.exec(l)?.[1]).filter((x): x is string => !!x);

export function parsePlanTemplate(md: string): PlanTemplateResult {
  const errors: string[] = [];
  const fm = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(md);
  if (!fm) return { ok: false, errors: ['falta el frontmatter (--- skill, title ---)'] };
  const meta = (key: string) => new RegExp(`^${key}:[ \\t]*(.+)$`, 'm').exec(fm[1])?.[1].trim();
  const skill = meta('skill');
  const title = meta('title');
  if (!skill || !(ALL_SKILLS as string[]).includes(skill)) errors.push(`skill inválida o ausente: ${skill ?? '(vacía)'}`);
  if (!title) errors.push('falta title en el frontmatter');

  // Secciones `## X` (fuera de comentarios HTML), por nombre.
  const body = fm[2].replace(/<!--[\s\S]*?-->/g, '');
  const parts = body.split(/^## +/m).slice(1).map((p) => {
    const nl = p.indexOf('\n');
    return { name: (nl < 0 ? p : p.slice(0, nl)).trim(), text: nl < 0 ? '' : p.slice(nl + 1) };
  });
  const names = parts.map((p) => p.name);
  for (const s of PLAN_SECTIONS) if (!names.includes(s)) errors.push(`falta la sección «## ${s}»`);
  const present = names.filter((n) => (PLAN_SECTIONS as readonly string[]).includes(n));
  const expected = PLAN_SECTIONS.filter((s) => present.includes(s));
  if (present.join('|') !== expected.join('|')) errors.push(`secciones fuera de orden (esperado: ${PLAN_SECTIONS.join(', ')})`);
  const sec = (n: string) => parts.find((p) => p.name === n)?.text ?? '';

  const steps: PlanStep[] = [];
  for (const line of sec('Pasos').split(/\r?\n/)) {
    const m = /^\s*(\d+)\.\s+(.*\S)\s*$/.exec(line);
    if (!m) continue;
    const [text, ...attrs] = m[2].split('|').map((s) => s.trim());
    const n0 = Number(m[1]);
    for (const a of attrs) {
      const key = /^([^:]*):/.exec(a)?.[1].trim() ?? a;
      if (!['subagente', 'ola', 'depende'].includes(key)) errors.push(`paso ${n0}: atributo desconocido «${key}»`);
    }
    const attr = (k: string) => attrs.find((a) => a.startsWith(`${k}:`))?.slice(k.length + 1).trim();
    const n = Number(m[1]);
    const subagent = attr('subagente') ?? '';
    const waveRaw = attr('ola');
    const wave = waveRaw === undefined ? 1 : /^\d+$/.test(waveRaw) ? Number(waveRaw) : NaN;
    const depRaw = attr('depende');
    const dependsOn = depRaw ? depRaw.split(',').map((d) => Number(d.trim())) : [];
    if (!subagent) errors.push(`paso ${n}: falta «subagente: <id>»`);
    else if (!subagentType(subagent)) errors.push(`paso ${n}: subagente desconocido: ${subagent}`);
    if (!Number.isInteger(wave) || wave < 1) errors.push(`paso ${n}: ola inválida: ${waveRaw}`);
    if (n !== steps.length + 1) errors.push(`paso ${n}: los pasos deben numerarse 1..N consecutivos (se esperaba ${steps.length + 1})`);
    for (const d of dependsOn) {
      const dep = steps.find((s) => s.n === d);
      if (!Number.isInteger(d) || d >= n || !dep) errors.push(`paso ${n}: depende de ${d}, que no es un paso anterior`);
      else if (dep.wave >= wave) errors.push(`paso ${n}: depende del paso ${d}, que no está en una ola anterior`);
    }
    steps.push({ n, text, subagent, wave, dependsOn });
  }
  if (!steps.length) errors.push('«## Pasos» no tiene pasos numerados');
  const perWave = new Map<number, number>();
  for (const s of steps) perWave.set(s.wave, (perWave.get(s.wave) ?? 0) + 1);
  for (const [w, c] of perWave) if (c > MAX_STEPS_PER_WAVE) errors.push(`la ola ${w} tiene ${c} pasos (máximo ${MAX_STEPS_PER_WAVE})`);

  const limits: Record<string, number> = {};
  for (const b of bullets(sec('Límites'))) {
    const m = /^([a-z_]+):\s*(\d+)$/.exec(b);
    if (!m || Number(m[2]) < 1) { errors.push(`límite mal formado: «${b}» (usa «tool: tope», entero >= 1)`); continue; }
    if (m[1] in limits) { errors.push(`límite repetido: ${m[1]}`); continue; }
    const def = toolDef(m[1]);
    if (!def) errors.push(`límite: la tool ${m[1]} no existe en el catálogo`);
    else if (def.risk === 'external') errors.push(`límite: la tool ${m[1]} es external`);
    limits[m[1]] = Number(m[2]);
  }

  const bud: Record<string, number> = {};
  for (const k of ['maxClaudeCalls', 'maxTurnsPerStep', 'maxMinutes']) {
    const raw = bullets(sec('Presupuesto')).map((b) => new RegExp(`^${k}:\\s*(\\S+)$`).exec(b)?.[1]).find(Boolean);
    const v = Number(raw);
    if (raw === undefined || !/^[1-9]\d*$/.test(raw) || !Number.isSafeInteger(v)) errors.push(`presupuesto: ${k} debe ser un entero decimal > 0`);
    else bud[k] = v;
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    template: {
      skill: skill as SkillName,
      title: title as string,
      questions: bullets(sec('Preguntas')),
      steps,
      limits,
      budget: { maxClaudeCalls: bud.maxClaudeCalls, maxTurnsPerStep: bud.maxTurnsPerStep, maxMinutes: bud.maxMinutes },
      risks: bullets(sec('Riesgos')),
      covers: bullets(sec('Este plan contempla')),
    },
  };
}
