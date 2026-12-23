import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CHAT_DIR, loadChats, parseChatFile } from './chat-loader.js';
import { SCOPE_KEYS } from './scopes/scope-keys.js';
import { CHAT_SKILLS } from './scopes/scope-skills.js';
import { HOOK_IDS } from './hooks/index.js';
import { TOOL_CATALOG } from './tools/tool-catalog.js';

// Copia de chat/ para romperla en cada caso sin tocar la real.
let tmp: string | undefined;
function copy() {
  tmp = mkdtempSync(join(tmpdir(), 'chat-'));
  cpSync(CHAT_DIR, tmp, { recursive: true });
  return tmp;
}
function edit(root: string, dir: string, fn: (s: string) => string) {
  const f = join(root, dir, 'system-prompt.md');
  writeFileSync(f, fn(readFileSync(f, 'utf8')));
}
afterEach(() => {
  if (tmp) rmSync(tmp, { recursive: true, force: true });
  tmp = undefined;
});

describe('chat-loader', () => {
  it('carga un chat por pantalla, en el orden de SCOPE_KEYS', () => {
    const chats = loadChats();
    expect(chats.map((c) => c.key)).toEqual([...SCOPE_KEYS]);
    expect(chats.find((c) => c.key === 'all')!.dir).toBe('assistant');
  });

  it('el chat assistant tiene todas las tools, skills del chat y hooks con "*"', () => {
    const all = loadChats().find((c) => c.key === 'all')!;
    expect(all.skills).toEqual(CHAT_SKILLS);
    expect(all.tools).toEqual(TOOL_CATALOG.map((t) => t.id));
    expect(all.hooks).toEqual(HOOK_IDS);
  });

  it('el frontmatter usa valores JSON y el cuerpo es el propósito', () => {
    const r = parseChatFile('---\nkey: "x"\nweb: true\nskills: ["a"]\n---\n\n  Hola.\n', 't');
    expect(r).toEqual({ key: 'x', web: true, skills: ['a'], body: 'Hola.' });
    expect(() => parseChatFile('sin frontmatter', 't')).toThrow(/frontmatter/);
    expect(() => parseChatFile('---\nweb: sí\n---\nx', 't')).toThrow(/no es JSON/);
  });

  it('rechaza una skill, un hook o una tool que no existen', () => {
    const root = copy();
    edit(root, 'companies', (s) => s.replace('"evaluar-empresa"', '"no-existe"'));
    expect(() => loadChats(root)).toThrow(/skill desconocida «no-existe»/);
    edit(root, 'companies', (s) => s.replace('"no-existe"', '"evaluar-empresa"').replace('hooks: []', 'hooks: ["x"]'));
    expect(() => loadChats(root)).toThrow(/hook desconocido «x»/);
    edit(root, 'companies', (s) => s.replace('hooks: ["x"]', 'hooks: []').replace('"enrich_company"', '"no_tool"'));
    expect(() => loadChats(root)).toThrow(/tool desconocida «no_tool»/);
  });

  it('rechaza chats que faltan, repetidos o rutas en dos chats', () => {
    const root = copy();
    rmSync(join(root, 'settings'), { recursive: true });
    expect(() => loadChats(root)).toThrow(/faltan chats: settings/);
    cpSync(join(CHAT_DIR, 'settings'), join(root, 'settings'), { recursive: true });
    cpSync(join(CHAT_DIR, 'settings'), join(root, 'settings-2'), { recursive: true });
    expect(() => loadChats(root)).toThrow(/definido dos veces/);
    rmSync(join(root, 'settings-2'), { recursive: true });
    edit(root, 'search', (s) => s.replace('["/search"]', '["/companies"]'));
    expect(() => loadChats(root)).toThrow(/ruta \/companies está en dos chats/);
  });
});

describe('plugins de skills', () => {
  it('monta un plugin por área con las skills de src/assistant/skills, idénticas', async () => {
    const { buildSkillPlugins, SKILLS_DIR } = await import('./chat-loader.js');
    const { SKILL_AREAS, hasSkills, skillPluginDirs } = await import('./scopes/scope-skills.js');
    const { ALL_SKILLS } = await import('./scopes/scope-skills.js');
    const root = buildSkillPlugins(SKILLS_DIR, mkdtempSync(join(tmpdir(), 'plugins-')));
    tmp = root;
    expect(hasSkills(root, ALL_SKILLS)).toBe(true);
    for (const [skill, area] of Object.entries(SKILL_AREAS)) {
      const original = readFileSync(join(SKILLS_DIR, skill, 'SKILL.md'), 'utf8');
      expect(readFileSync(join(root, 'plugins', area, 'skills', skill, 'SKILL.md'), 'utf8')).toBe(original);
      const manifest = JSON.parse(readFileSync(join(root, 'plugins', area, '.claude-plugin', 'plugin.json'), 'utf8')) as { name: string };
      expect(manifest.name).toBe(`findwork-${area}`);
    }
    expect(skillPluginDirs(root, ['evaluar-empresa'])).toEqual([join(root, 'plugins', 'empresas')]);
  });
});

describe('plugins de skills · procesos concurrentes', () => {
  it('montar de nuevo (otro proceso: API, worker) no borra el directorio que ya usa otro', async () => {
    const { buildSkillPlugins, SKILLS_DIR } = await import('./chat-loader.js');
    const first = buildSkillPlugins(SKILLS_DIR);
    const second = buildSkillPlugins(SKILLS_DIR);
    try {
      expect(second).not.toBe(first);
      expect(readFileSync(join(first, 'skills', 'evaluar-empresa', 'SKILL.md'), 'utf8')).toMatch(/^---/);
    } finally {
      rmSync(first, { recursive: true, force: true });
      rmSync(second, { recursive: true, force: true });
    }
  });
});
