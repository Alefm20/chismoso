import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isPermissionKey, PLUGIN_DENIED_PERMISSIONS } from '../../../../core/auth/permission-registry.js';
import { PROPOSAL_ACTIONS } from '../proposal-actions.js';
import type { ProposalAction } from './proposal-action.js';

// Cada slice añade sus acciones en <dominio>.actions.ts: el registro común las une todas.
const DIR = fileURLToPath(new URL('./', import.meta.url));
const files = readdirSync(DIR).filter((f) => f.endsWith('.actions.ts'));

describe('acciones de propuesta por dominio', () => {
  it('hay un archivo por dominio que propone', () => {
    expect(files.sort()).toEqual(
      ['agents', 'catalog', 'collection', 'fx', 'general', 'knowledge', 'market', 'recipes', 'store', 'study'].map((d) => `${d}.actions.ts`),
    );
  });

  it('cada acción declara el permiso de quien la confirma, y el asistente la puede proponer', () => {
    for (const [name, action] of Object.entries(PROPOSAL_ACTIONS) as [string, ProposalAction<unknown>][]) {
      expect(isPermissionKey(action.permission), name).toBe(true);
      expect(PLUGIN_DENIED_PERMISSIONS.has(action.proposeWith ?? action.permission), `${name}: declara proposeWith`).toBe(false);
    }
  });

  it('el registro une las de todos los archivos, sin nombres repetidos', async () => {
    const names: string[] = [];
    for (const f of files) {
      const mod = (await import(`./${f.replace(/\.ts$/, '.js')}`)) as Record<string, Record<string, unknown>>;
      for (const group of Object.values(mod)) names.push(...Object.keys(group));
    }
    expect(names.sort()).toEqual(Object.keys(PROPOSAL_ACTIONS).sort());
    expect(new Set(names).size).toBe(names.length);
  });
});
