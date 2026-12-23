import { SCOPES, scopeDef, scopeViews } from './scope-registry.js';
import { SCOPE_KEYS } from './scope-keys.js';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { skillView } from './scope-skills.js';

describe('scope registry', () => {
  it('define exactamente los ámbitos declarados', () => {
    expect(SCOPES.map((s) => s.key).sort()).toEqual([...SCOPE_KEYS].sort());
    for (const k of SCOPE_KEYS) expect(scopeDef(k).key).toBe(k);
  });

  it('cada ruta del dashboard pertenece a un solo ámbito', () => {
    const all = SCOPES.flatMap((s) => s.paths);
    expect(new Set(all).size).toBe(all.length);
    for (const p of all) expect(p).toMatch(/^\/[a-z-]*$/);
    expect(scopeDef('summary').paths).toEqual(['/']);
    expect(scopeDef('all').paths).toEqual(['/assistant']);
  });

  it('cada ámbito trae sugerencias para el chat flotante', () => {
    for (const s of SCOPES) expect(s.suggestions.length).toBeGreaterThanOrEqual(2);
  });

  it('la vista pública incluye los ids de tools de cada ámbito', () => {
    const views = scopeViews();
    const profile = views.find((v) => v.key === 'profile');
    expect(profile?.tools).toContain('get_profile');
    expect(profile?.tools).not.toContain('trigger_search');
    expect(views.find((v) => v.key === 'all')?.tools.length).toBeGreaterThan(profile!.tools.length);
  });

  it('reparte las skills por ámbito; `all` las tiene todas', () => {
    const search = ['buscar-empleadores', 'buscar-empleos', 'prospectar-clientes'];
    const every = [...search, 'evaluar-empresa', 'gestionar-correos', 'ingenieria-cv'];
    expect(scopeDef('all').skills).toEqual(every);
    expect(scopeDef('companies').skills).toEqual([...search, 'evaluar-empresa', 'gestionar-correos']);
    // Paquete correo: la skill gestionar-correos va donde están sus tools.
    expect(scopeDef('communications').skills).toEqual(['gestionar-correos']);
    expect(scopeDef('applications').skills).toEqual(['gestionar-correos']);
    expect(scopeDef('profile').skills).toEqual(['ingenieria-cv']);
    expect(scopeDef('search').skills).toEqual(search);
    for (const k of SCOPE_KEYS.filter((x) => !['all', 'companies', 'profile', 'search', 'communications', 'applications'].includes(x))) {
      expect(scopeDef(k).skills).toEqual([]);
    }
  });

  it('la vista pública da nombre y descripción (del SKILL.md) de cada skill', () => {
    const views = scopeViews(resolve(process.cwd(), '../findwork-claude'));
    const skills = views.find((v) => v.key === 'search')!.skills;
    expect(skills.map((s) => s.name)).toEqual(['buscar-empleadores', 'buscar-empleos', 'prospectar-clientes']);
    expect(skills[1].description).toMatch(/^Busca y resume ofertas de empleo/);
    expect(views.find((v) => v.key === 'profile')!.skills.map((s) => s.name)).toEqual(['ingenieria-cv']);
    // Sin plugin configurado no hay skills que ofrecer.
    expect(scopeViews().find((v) => v.key === 'all')!.skills).toEqual([]);
  });

  it('la descripción solo se lee del frontmatter, no del cuerpo', () => {
    const root = mkdtempSync(join(tmpdir(), 'skill-'));
    mkdirSync(join(root, 'skills', 'buscar-empleos'), { recursive: true });
    writeFileSync(join(root, 'skills', 'buscar-empleos', 'SKILL.md'), '---\nname: buscar-empleos\n---\n\ndescription: texto del cuerpo\n');
    expect(skillView(root, 'buscar-empleos').description).toBe('');
    rmSync(root, { recursive: true, force: true });
  });
});
