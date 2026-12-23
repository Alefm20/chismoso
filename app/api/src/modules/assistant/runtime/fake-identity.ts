// Solo para tests unitarios: la persona existe y tiene los permisos dados (todos por defecto).
import { PERMISSION_KEYS } from '../../../core/auth/permission-registry.js';
import { DEFAULT_POLICIES } from '../../../core/system-settings/system-settings.schemas.js';
import type { AgentIdentity } from './agent-identity.js';

export const FAKE_TOKEN = 'token.de.prueba';
export const FAKE_SEARCH_TOKEN = 'token.solo.cuenta';

export function fakeIdentity(permissions: readonly string[] = PERMISSION_KEYS): AgentIdentity {
  const fake: Pick<AgentIdentity, 'of' | 'token' | 'searchToken'> = {
    of: async ({ tenantId, userId }) =>
      userId ? { access: { tenantId, userId, sessionVersion: 1, roleId: 'r', permissions: new Set(permissions) }, policies: DEFAULT_POLICIES } : null,
    token: async () => FAKE_TOKEN,
    searchToken: async () => FAKE_SEARCH_TOKEN,
  };
  return fake as AgentIdentity;
}
