import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TOOL_CATALOG, assertNoExternal, toolDef } from './tool-catalog.js';
import { SCOPE_KEYS } from '../scopes/scope-keys.js';
import { toolsForScope } from '../scopes/scope-registry.js';

// Pantallas (sin `all`) cuyo chat declara la tool.
const scopesOf = (id: string) => SCOPE_KEYS.filter((k) => k !== 'all' && toolsForScope(k).some((t) => t.id === id));

describe('tool catalog', () => {
  it('update_company_research escribe con aceptación en empresas y búsqueda (S3)', () => {
    expect(toolDef('update_company_research')).toMatchObject({ risk: 'write', acceptance: true });
    expect(scopesOf('update_company_research')).toEqual(['companies', 'search']);
  });

  it('ids únicos y con snake_case', () => {
    const ids = TOOL_CATALOG.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9_]*$/);
  });

  it('`all` expone todo el catálogo y los ámbitos de página solo parte', () => {
    expect(toolsForScope('all')).toHaveLength(TOOL_CATALOG.length);
    for (const key of SCOPE_KEYS.filter((k) => k !== 'all')) {
      const tools = toolsForScope(key);
      expect(tools.length).toBeGreaterThan(0);
      expect(tools.length).toBeLessThan(TOOL_CATALOG.length);
    }
  });

  it('toda tool está en al menos un ámbito de página', () => {
    for (const t of TOOL_CATALOG) expect(scopesOf(t.id).length).toBeGreaterThan(0);
  });

  it('toda tool que escribe datos exige aceptación, salvo propose_knowledge (queda PENDING)', () => {
    // Las propose_* no ejecutan: crean una tarjeta que la persona confirma.
    for (const t of TOOL_CATALOG.filter((x) => x.risk === 'write' && x.id !== 'propose_knowledge' && x.id !== 'propose_plan' && x.id !== 'save_resume_draft' && x.id !== 'update_resume_brief' && x.id !== 'propose_application_send' && x.id !== 'propose_outreach_send' && x.id !== 'start_web_search' && x.id !== 'finish_web_search' && !/^propose_(review|delete|resume|discard|cancel)_/.test(x.id))) {
      expect(t.acceptance, t.id).toBe(true);
    }
    expect(toolDef('propose_knowledge')?.acceptance).toBe(false);
  });

  it('Perfil: solo las tools de escritura permitidas; nada que confirme, borre o suba', () => {
    const ids = toolsForScope('profile').map((t) => t.id);
    for (const forbidden of ['review_fact', 'confirm_fact', 'delete_fact', 'delete_resume', 'upload_resume', 'confirm_preferences']) {
      expect(ids).not.toContain(forbidden);
    }
    const writes = toolsForScope('profile').filter((t) => t.risk !== 'read').map((t) => t.id).sort();
    expect(writes).toEqual([
      'add_manual_offer',
      'add_technology',
      'create_fact',
      'propose_delete_fact',
      'propose_delete_resume',
      'propose_knowledge',
      'propose_resume_version',
      'propose_review_fact',
      'research_offer',
      'save_resume_draft',
      'update_preferences',
      'update_resume_brief',
      'update_skills',
    ]);
    for (const id of ['list_resumes', 'read_resume', 'list_facts', 'get_preferences', 'get_profile', 'get_resume_draft']) expect(ids).toContain(id);
  });

  it('B3a · ofertas: leer y añadir a mano (con aceptación) solo en Perfil', () => {
    expect(toolDef('list_saved_offers')).toMatchObject({ risk: 'read', acceptance: false });
    expect(scopesOf('list_saved_offers')).toEqual(['profile']);
    expect(toolDef('get_offer')).toMatchObject({ risk: 'read', acceptance: false });
    expect(scopesOf('get_offer')).toEqual(['profile']);
    expect(toolDef('add_manual_offer')).toMatchObject({ risk: 'write', acceptance: true });
    expect(scopesOf('add_manual_offer')).toEqual(['profile']);
    expect(toolDef('research_offer')).toMatchObject({ risk: 'write', acceptance: true });
    expect(scopesOf('research_offer')).toEqual(['profile']);
    expect(toolDef('get_offer_research')).toMatchObject({ risk: 'read', acceptance: false });
    expect(scopesOf('get_offer_research')).toEqual(['profile']);
  });

  it('Candidaturas: el agente prepara y propone, pero no hay tool que apruebe ni envíe', () => {
    const ids = toolsForScope('applications').map((t) => t.id);
    for (const id of ['prepare_application', 'choose_email_template', 'preview_application_email', 'propose_application_send']) expect(ids).toContain(id);
    for (const forbidden of ['send_application', 'approve_draft', 'create_approval', 'send_email']) expect(ids).not.toContain(forbidden);
    expect(toolDef('propose_application_send')?.risk).not.toBe('external');
  });

  it('S4 · Prospectos: el agente prepara el correo (con aceptación) y propone el envío (tarjeta), nunca aprueba ni envía', () => {
    for (const scope of ['companies', 'search'] as const) {
      const ids = toolsForScope(scope).map((t) => t.id);
      expect(ids, scope).toContain('prepare_outreach_email');
      expect(ids, scope).toContain('propose_outreach_send');
      for (const forbidden of ['send_outreach', 'approve_outreach', 'create_approval', 'send_email']) expect(ids).not.toContain(forbidden);
    }
    expect(toolDef('prepare_outreach_email')).toMatchObject({ risk: 'write', acceptance: true });
    expect(toolDef('propose_outreach_send')).toMatchObject({ risk: 'write', acceptance: false });
  });

  it('S4 · propose_plan: escribe sin aceptación (la tarjeta del plan es la aprobación) y solo está en pantallas que pueden ir a segundo plano', () => {
    expect(toolDef('propose_plan')).toMatchObject({ risk: 'write', acceptance: false });
    expect([...scopesOf('propose_plan')].sort()).toEqual(['agent', 'companies', 'opportunities', 'search']);
    expect(toolsForScope('all').map((t) => t.id)).toContain('propose_plan');
  });

  it('el catálogo no tiene tools externas y assertNoExternal las rechaza', () => {
    expect(() => assertNoExternal(TOOL_CATALOG)).not.toThrow();
    expect(() => assertNoExternal([{ id: 'send_x', risk: 'external', summary: '', acceptance: true }])).toThrow(/send_x/);
  });

  it('Comunicaciones (paquete correo): lee, edita y propone descartar; nada que apruebe, envíe ni cancele', () => {
    const writes = toolsForScope('communications').filter((t) => t.risk !== 'read' && t.id !== 'propose_knowledge').map((t) => t.id);
    expect(writes).toEqual(['revise_email_draft', 'propose_discard_email_draft']);
    expect(toolDef('revise_email_draft')).toMatchObject({ risk: 'write', acceptance: true });
    const ids = toolsForScope('communications').map((t) => t.id);
    for (const forbidden of ['send_email', 'approve_draft', 'create_approval', 'cancel_queued_send', 'propose_outreach_send', 'propose_application_send']) expect(ids).not.toContain(forbidden);
  });

  it('los ámbitos de solo lectura no incluyen tools que modifican datos de negocio', () => {
    for (const key of ['summary', 'opportunities', 'agent', 'settings'] as const) {
      const writes = toolsForScope(key).filter((t) => t.risk !== 'read' && t.id !== 'propose_knowledge' && t.id !== 'propose_plan' && t.id !== 'propose_cancel_plan');
      expect(writes.map((t) => t.id), key).toEqual([]);
    }
  });
});

// Contrato con el plugin (repo hermano): cada tool del catálogo debe existir en
// su manifiesto; si no, el ámbito la anunciaría y Claude no podría usarla.
// Se omite si el plugin no está junto a la API (CI de un solo repo).
const MANIFEST = resolve(process.cwd(), '../findwork-claude/tools.manifest.json');

describe('contrato con findwork-claude', () => {
  it.skipIf(!existsSync(MANIFEST))('todas las tools del catálogo existen en tools.manifest.json', () => {
    const { tools } = JSON.parse(readFileSync(MANIFEST, 'utf8')) as { tools: string[] };
    const missing = TOOL_CATALOG.map((t) => t.id).filter((id) => !tools.includes(id));
    expect(missing, 'falta en el plugin (o ejecuta `npm run manifest` allí)').toEqual([]);
  });
});
