import * as loader from './chat-loader.js';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { TEST_SKILL, testSkillsSource } from './scopes/test-skills.js';
import { CHAT_DIR, buildSkillPlugins, loadChats, parseChatFile } from './chat-loader.js';
import { SCOPE_KEYS } from './scopes/scope-keys.js';
import { ALL_SKILLS, CHAT_SKILLS, SKILL_AREAS, hasSkills, skillPluginDirs } from './scopes/scope-skills.js';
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
    edit(root, 'agent', (s) => s.replace('skills: []', 'skills: ["no-existe"]'));
    expect(() => loadChats(root)).toThrow(/skill desconocida «no-existe»/);
    edit(root, 'agent', (s) => s.replace('"no-existe"', `"${TEST_SKILL}"`).replace('hooks: []', 'hooks: ["x"]'));
    expect(() => loadChats(root)).toThrow(/hook desconocido «x»/);
    edit(root, 'agent', (s) => s.replace('hooks: ["x"]', 'hooks: []').replace('"propose_plan"', '"no_tool"'));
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
    edit(root, 'agent', (s) => s.replace('["/agent"]', '["/settings"]'));
    expect(() => loadChats(root)).toThrow(/ruta \/settings está en dos chats/);
  });
});

describe('plugins de skills', () => {
  it('monta un plugin por área con las skills registradas, idénticas', () => {
    const source = testSkillsSource();
    tmp = mkdtempSync(join(tmpdir(), 'plugins-'));
    const root = buildSkillPlugins(source, tmp);
    expect(hasSkills(root, ALL_SKILLS)).toBe(true);
    for (const [skill, area] of Object.entries(SKILL_AREAS)) {
      const original = readFileSync(join(source, skill, 'SKILL.md'), 'utf8');
      expect(readFileSync(join(root, 'plugins', area, 'skills', skill, 'SKILL.md'), 'utf8')).toBe(original);
      const manifest = JSON.parse(readFileSync(join(root, 'plugins', area, '.claude-plugin', 'plugin.json'), 'utf8')) as { name: string };
      expect(manifest.name).toBe(`chismoso-${area}`);
    }
    expect(skillPluginDirs(root, [TEST_SKILL])).toEqual([join(root, 'plugins', 'mercado')]);
    rmSync(source, { recursive: true, force: true });
  });

  it('sin skills no monta nada: ignora .gitkeep y tolera que falte la carpeta', () => {
    const source = mkdtempSync(join(tmpdir(), 'vacia-'));
    writeFileSync(join(source, '.gitkeep'), '');
    tmp = mkdtempSync(join(tmpdir(), 'plugins-'));
    mkdirSync(join(tmp, 'a'));
    expect(readdirSync(buildSkillPlugins(source, join(tmp, 'a')))).toEqual([]);
    expect(readdirSync(buildSkillPlugins(join(source, 'no-existe'), join(tmp, 'a')))).toEqual([]);
    rmSync(source, { recursive: true, force: true });
  });

  it('montar de nuevo (otro proceso: API, worker) no borra el directorio que ya usa otro', () => {
    const source = testSkillsSource();
    const first = buildSkillPlugins(source);
    const second = buildSkillPlugins(source);
    try {
      expect(second).not.toBe(first);
      expect(existsSync(join(first, 'skills', TEST_SKILL, 'SKILL.md'))).toBe(true);
    } finally {
      for (const d of [source, first, second]) rmSync(d, { recursive: true, force: true });
    }
  });
});

describe('hasPlanTemplates', () => {
  it('solo si alguna skill registrada trae plan.md', () => {
    const source = testSkillsSource();
    try {
      expect(loader.hasPlanTemplates(source)).toBe(false);
      writeFileSync(join(source, 'plan.md'), 'x'); // suelto: no es de ninguna skill
      expect(loader.hasPlanTemplates(source)).toBe(false);
      writeFileSync(join(source, TEST_SKILL, 'plan.md'), 'x');
      expect(loader.hasPlanTemplates(source)).toBe(true);
      expect(loader.hasPlanTemplates()).toBe(false); // la API hoy no trae ninguna
    } finally {
      rmSync(source, { recursive: true, force: true });
    }
  });
});
