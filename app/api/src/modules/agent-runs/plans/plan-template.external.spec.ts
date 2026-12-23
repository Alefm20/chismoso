import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';

// El catálogo real no tiene tools external: se simula una para probar el rechazo.
vi.mock('../../assistant/tools/tool-catalog.js', async (orig) => {
  const real = await orig<typeof import('../../assistant/tools/tool-catalog.js')>();
  return {
    ...real,
    toolDef: (id: string) => (id === 'send_mail' ? { id, risk: 'external', summary: '', acceptance: false } : real.toolDef(id)),
  };
});

it('rechaza una tool external en Límites', async () => {
  await import('../subagents/test-subagents.js');
  const { parsePlanTemplate } = await import('./plan-template.js');
  const md = readFileSync(new URL('./plan-template.example.md', import.meta.url), 'utf8').replace('- knowledge_context: 3', '- send_mail: 1');
  const r = parsePlanTemplate(md);
  expect(r.ok).toBe(false);
  expect(!r.ok && r.errors.join()).toContain('send_mail es external');
});
