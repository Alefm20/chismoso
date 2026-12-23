import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AssistantService } from './assistant.service.js';
import { BACKGROUND_SKILLS, hasSkills } from './scopes/scope-skills.js';

// S5 review: rutas relativas del .env se resuelven contra la raíz de la API.
describe('AssistantService settings', () => {
  const make = (env: Record<string, string>) =>
    new AssistantService({} as never, {} as never, new ConfigService(env), {} as never, {} as never, {} as never, {} as never, {} as never) as unknown as {
      settings: { mcpServerPath: string; pluginDir?: string };
    };

  it('resuelve mcpServerPath y pluginDir relativos contra process.cwd()', () => {
    const s = make({ ASSISTANT_MCP_SERVER: '../x/main.js', ASSISTANT_PLUGIN_DIR: '../findwork-claude' }).settings;
    expect(s.mcpServerPath).toBe(resolve(process.cwd(), '../x/main.js'));
    expect(s.pluginDir).toBe(resolve(process.cwd(), '../findwork-claude'));
  });

  it('sin variables usa el MCP por defecto y las skills de la API', () => {
    const s = make({}).settings;
    expect(s.mcpServerPath).toBe(resolve(process.cwd(), '../findwork-claude/dist/main.js'));
    // Plugin montado desde src/assistant/skills, con todas las del chat.
    expect(s.pluginDir!.startsWith(join(tmpdir(), 'findwork-skill-plugins-'))).toBe(true);
    expect(hasSkills(s.pluginDir!)).toBe(true);
    expect(hasSkills(s.pluginDir!, BACKGROUND_SKILLS)).toBe(true);
  });

  it.each(['', '../no-existe', '.'])('sin skills utilizables (%j) no hay pluginDir ni skills en los ámbitos', (dir) => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const service = make({ ASSISTANT_PLUGIN_DIR: dir });
    expect(service.settings.pluginDir).toBeUndefined();
    const { scopes } = (service as unknown as AssistantService).scopes();
    expect(scopes.flatMap((x) => x.skills)).toEqual([]);
    // Vacío es desactivarlas a propósito; una ruta que no sirve se avisa (una vez).
    expect(warn).toHaveBeenCalledTimes(dir ? 1 : 0);
    warn.mockRestore();
  });

  it('respeta rutas absolutas', () => {
    expect(make({ ASSISTANT_MCP_SERVER: '/opt/mcp/main.js' }).settings.mcpServerPath).toBe('/opt/mcp/main.js');
  });
});
