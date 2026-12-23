import { TEST_SKILL, testSkillsSource } from './scopes/test-skills.js';
import { rmSync } from 'node:fs';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { viewer } from '../../core/prisma/fake-tenant-db.js';
import { fakeIdentity } from './runtime/fake-identity.js';
import { AssistantService } from './assistant.service.js';

const ME = viewer('ia.usar');
import { buildSkillPlugins } from './chat-loader.js';

// Con skills registradas (las de ejemplo): solo se ofrecen si el plugin las trae.
describe('AssistantService · skills del plugin', () => {
  const make = (dir: string) =>
    new AssistantService({} as never, {} as never, new ConfigService({ ASSISTANT_PLUGIN_DIR: dir }), {} as never, {} as never, {} as never, {} as never, {} as never, fakeIdentity());
  const names = async (s: AssistantService) => (await s.scopes(ME)).scopes.flatMap((x) => x.skills.map((k) => k.name));

  it.each(['', '../no-existe', '.'])('sin skills utilizables (%j) no hay pluginDir ni skills en los ámbitos', async (dir) => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const service = make(dir);
    expect(await names(service)).toEqual([]);
    expect(await names(service)).toEqual([]);
    // Vacío es desactivarlas a propósito; una ruta que no sirve se avisa (una vez).
    expect(warn).toHaveBeenCalledTimes(dir ? 1 : 0);
    warn.mockRestore();
  });

  it('con el plugin montado, la skill del chat se ofrece con su descripción', async () => {
    const source = testSkillsSource();
    const root = buildSkillPlugins(source);
    const all = (await make(root).scopes(ME)).scopes.find((s) => s.key === 'all')!;
    expect(all.skills).toContainEqual({ name: TEST_SKILL, description: `Descripción de ${TEST_SKILL}` });
    for (const d of [source, root]) rmSync(d, { recursive: true, force: true });
  });
});
