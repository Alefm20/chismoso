// S13-B (REQ-110, REQ-111): cada asistente tiene exactamente las tools y skills de su fila en
// la tabla del plan, y el general, todas. Los textos no nombran lo que su pantalla no tiene.
import { describe, expect, it } from 'vitest';
import { SUBAGENT_TYPES } from '../src/modules/agent-runs/subagents/subagent-types.js';
import { loadBaseTemplate, loadChats } from '../src/modules/assistant/chat-loader.js';
import { CHAT_SKILLS } from '../src/modules/assistant/scopes/scope-skills.js';
import { PLAN_COMMON_TOOLS, PLAN_TABLE } from '../src/modules/assistant/scopes/test-plan-table.js';
import { TOOL_CATALOG } from '../src/modules/assistant/tools/tool-catalog.js';

const chats = loadChats();
const catalog = TOOL_CATALOG.map((t) => t.id);
const general = chats.find((c) => c.key === 'all')!;
const pages = chats.filter((c) => c.key !== 'all');
/** Todo nombre_con_guion_bajo es una tool: así una mal escrita también cuenta. */
const cited = (text: string) => [...new Set([...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]))];

describe('matriz pantalla × tools × skills', () => {
  it.each(pages.map((c) => [c.key, c] as const))('%s tiene lo de su fila, ni más ni menos', (key, chat) => {
    const { own, skills } = PLAN_TABLE[key];
    expect([...chat.tools].sort()).toEqual([...own, ...PLAN_COMMON_TOOLS].sort());
    expect([...chat.skills].sort()).toEqual([...skills].sort());
  });

  it('el general tiene todas las tools y skills, y no hay ninguna que no esté en la tabla', () => {
    expect(general.tools).toEqual(catalog);
    expect(general.skills).toEqual(CHAT_SKILLS);
    const rows = Object.values(PLAN_TABLE).filter((r) => r.own !== '*');
    expect([...catalog].sort()).toEqual([...new Set([...rows.flatMap((r) => r.own), ...PLAN_COMMON_TOOLS])].sort());
    expect([...CHAT_SKILLS].sort()).toEqual([...new Set(rows.flatMap((r) => r.skills))].sort());
  });

  it('ningún texto nombra una tool que su pantalla no tiene', () => {
    for (const { key, purpose, tools } of chats) expect([key, cited(purpose).filter((t) => !tools.includes(t))]).toEqual([key, []]);
    expect(cited(loadBaseTemplate()).filter((t) => !PLAN_COMMON_TOOLS.includes(t))).toEqual([]);
  });

  it('los subagentes solo usan tools y skills que existen', () => {
    for (const s of SUBAGENT_TYPES) {
      expect([s.id, s.tools.filter((t) => !catalog.includes(t))]).toEqual([s.id, []]);
      expect([s.id, s.skills.filter((k) => !CHAT_SKILLS.includes(k))]).toEqual([s.id, []]);
    }
  });
});

describe('asistente general', () => {
  it('sabe a qué pantalla llevar y qué guía usar: todas, por su nombre', () => {
    for (const { label } of pages) expect(general.purpose).toContain(`- **${label}**:`);
    for (const skill of CHAT_SKILLS) expect(general.purpose).toContain(`: ${skill}.`);
  });

  it('dice cuándo proponer un plan y qué no puede hacer', () => {
    expect(general.purpose).toContain('Cuándo proponer un plan:');
    expect(general.purpose).toMatch(/Qué no puedes hacer[\s\S]*aprobar planes o recetas[\s\S]*Escribir en TioDomin[\s\S]*contactos guardados/);
  });

  it('las reglas de proponer están una sola vez, en la parte común', () => {
    expect(loadBaseTemplate()).toContain('«approver»');
    for (const { key, purpose } of pages.filter((c) => c.key !== 'store')) expect([key, purpose.includes('waitsFor')]).toEqual([key, false]);
  });
});
