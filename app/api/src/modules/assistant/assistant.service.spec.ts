import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { viewer } from '../../core/prisma/fake-tenant-db.js';
import { fakeIdentity } from './runtime/fake-identity.js';
import { AssistantService } from './assistant.service.js';
import { CHAT_SKILLS } from './scopes/scope-skills.js';

const ME = viewer('ia.usar');

// S5 review: rutas relativas del .env se resuelven contra la raíz de la API.
describe('AssistantService settings', () => {
  const make = (env: Record<string, string>) =>
    new AssistantService({} as never, {} as never, new ConfigService(env), {} as never, {} as never, {} as never, {} as never, {} as never, fakeIdentity()) as unknown as {
      settings: { mcpServerPath: string; pluginDir?: string };
    };

  it('resuelve mcpServerPath y pluginDir relativos contra process.cwd()', () => {
    const s = make({ ASSISTANT_MCP_SERVER: '../x/main.js', ASSISTANT_PLUGIN_DIR: '../claude' }).settings;
    expect(s.mcpServerPath).toBe(resolve(process.cwd(), '../x/main.js'));
    expect(s.pluginDir).toBe(resolve(process.cwd(), '../claude'));
  });

  it('sin variables usa el MCP por defecto y las skills de la API ', () => {
    const s = make({}).settings;
    expect(s.mcpServerPath).toBe(resolve(process.cwd(), '../claude/dist/main.js'));
    expect(s.pluginDir!.startsWith(join(tmpdir(), 'chismoso-skill-plugins-'))).toBe(true);
  });

  it.each([['', []], ['../claude', CHAT_SKILLS]])('con ASSISTANT_PLUGIN_DIR %j el asistente general ofrece las que hay y no avisa', async (dir, skills) => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const service = make({ ASSISTANT_PLUGIN_DIR: dir });
    expect((await (service as unknown as AssistantService).scopes(ME)).scopes.find((x) => x.key === 'all')!.skills.map((x) => x.name)).toEqual(skills);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('respeta rutas absolutas', () => {
    expect(make({ ASSISTANT_MCP_SERVER: '/opt/mcp/main.js' }).settings.mcpServerPath).toBe('/opt/mcp/main.js');
  });
});

describe('borrar la transcripción de Claude', () => {
  it('solo dice que la borró si existía', () => {
    const configDir = mkdtempSync(join(tmpdir(), 'chismoso-claude-'));
    const service = new AssistantService({} as never, {} as never, new ConfigService({ CLAUDE_CONFIG_DIR: configDir }), {} as never, {} as never, {} as never, {} as never, {} as never, fakeIdentity()) as unknown as {
      removeClaudeTranscript(id: string | null): boolean;
    };
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      const cwd = join(tmpdir(), 'chismoso-assistant');
      mkdirSync(cwd, { recursive: true });
      const dir = join(configDir, 'projects', realpathSync(cwd).replace(/[^A-Za-z0-9]/g, '-'));
      mkdirSync(dir, { recursive: true });
      const file = join(dir, 'sess-1.jsonl');
      writeFileSync(file, '{}');
      expect(service.removeClaudeTranscript('sess-1')).toBe(true);
      expect(existsSync(file)).toBe(false);
      expect(service.removeClaudeTranscript('sess-1')).toBe(false);
      expect(service.removeClaudeTranscript('../sess-1')).toBe(false);
      expect(service.removeClaudeTranscript(null)).toBe(false);
      expect(warn).not.toHaveBeenCalled(); // que no exista no es un fallo
    } finally {
      warn.mockRestore();
      rmSync(configDir, { recursive: true, force: true });
    }
  });
});
