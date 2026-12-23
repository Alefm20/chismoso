import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePlanTemplate } from './plan-template.js';

const example = readFileSync(new URL('./plan-template.example.md', import.meta.url), 'utf8');
const errorsOf = (md: string) => {
  const r = parsePlanTemplate(md);
  if (r.ok) throw new Error('se esperaba un plan inválido');
  return r.errors.join('\n');
};

describe('parsePlanTemplate', () => {
  it('parsea la plantilla de ejemplo', () => {
    const r = parsePlanTemplate(example);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.template.skill).toBe('buscar-empleadores');
    expect(r.template.steps.map((s) => [s.n, s.wave, s.dependsOn])).toEqual([[1, 1, []], [2, 1, []], [3, 2, [1, 2]]]);
    expect(r.template.limits).toEqual({ run_osm_search: 3, create_company_target: 20 });
    expect(r.template.budget).toEqual({ maxClaudeCalls: 6, maxTurnsPerStep: 20, maxMinutes: 30 });
  });

  it('la ola por defecto es 1', () => {
    const r = parsePlanTemplate(example.replace(' | ola: 1\n2.', '\n2.'));
    expect(r.ok && r.template.steps[0].wave).toBe(1);
  });

  it('rechaza una sección faltante', () => {
    expect(errorsOf(example.replace('## Riesgos', '## Otra'))).toContain('falta la sección «## Riesgos»');
  });
  it('rechaza un subagente desconocido', () => {
    expect(errorsOf(example.replace('subagente: investigador-web', 'subagente: mago'))).toContain('subagente desconocido: mago');
  });
  it('rechaza 3 pasos en una ola', () => {
    expect(errorsOf(example.replace('| ola: 2 | depende: 1,2', '| ola: 1'))).toContain('la ola 1 tiene 3 pasos');
  });
  it('rechaza una dependencia hacia delante', () => {
    expect(errorsOf(example.replace('| depende: 1,2', '| depende: 4'))).toContain('depende de 4');
  });
  it('rechaza una tool external en Límites', () => {
    const md = example.replace('- run_osm_search: 3', '- herramienta_inventada: 3');
    expect(errorsOf(md)).toContain('no existe en el catálogo');
  });
  it('rechaza un presupuesto no numérico', () => {
    expect(errorsOf(example.replace('maxMinutes: 30', 'maxMinutes: 0'))).toContain('maxMinutes');
  });

  it('rechaza dependencia en la misma ola', () => {
    expect(errorsOf(example.replace('| ola: 2 | depende: 1,2', '| ola: 1 | depende: 1'))).toContain('no está en una ola anterior');
  });
  it('rechaza numeración no consecutiva o repetida', () => {
    expect(errorsOf(example.replace('3. Evaluar', '2. Evaluar'))).toContain('consecutivos');
    expect(errorsOf(example.replace('3. Evaluar', '5. Evaluar'))).toContain('consecutivos');
  });
  it('rechaza límites con tope 0 o repetidos', () => {
    expect(errorsOf(example.replace('run_osm_search: 3', 'run_osm_search: 0'))).toContain('mal formado');
    expect(errorsOf(example.replace('- create_company_target: 20', '- run_osm_search: 4'))).toContain('límite repetido');
  });
  it('rechaza atributos de paso desconocidos', () => {
    expect(errorsOf(example.replace('| ola: 2', '| olas: 2'))).toContain('atributo desconocido «olas»');
  });
  it('rechaza presupuesto decimal o hexadecimal', () => {
    expect(errorsOf(example.replace('maxMinutes: 30', 'maxMinutes: 1.5'))).toContain('maxMinutes');
    expect(errorsOf(example.replace('maxMinutes: 30', 'maxMinutes: 0x10'))).toContain('maxMinutes');
  });
  it('acepta CRLF y espacios extra', () => {
    const r = parsePlanTemplate(example.replace(/\n/g, '\r\n').replace('| subagente: buscador-empleadores', '  |   subagente:   buscador-empleadores  '));
    expect(r.ok).toBe(true);
  });
  it('rechaza frontmatter ausente o malformado', () => {
    expect(errorsOf('## Preguntas\n')).toContain('frontmatter');
    expect(errorsOf(example.replace('skill: buscar-empleadores', 'skill: otra'))).toContain('skill inválida');
    expect(errorsOf(example.replace('title: Buscar empresas que contraten con mi stack\n', ''))).toContain('falta title');
  });
});
