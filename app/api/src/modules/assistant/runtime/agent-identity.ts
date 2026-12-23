import { Injectable } from '@nestjs/common';
import { AccessService, type Access } from '../../../core/auth/access.service.js';
import type { Who } from '../../../core/context/identity.js';
import type { AutonomyPolicies } from '../../../core/system-settings/system-settings.schemas.js';
import { SystemSettingsService } from '../../../core/system-settings/system-settings.service.js';

/** Persona por la que actúa una ejecución, con lo que puede hacer al empezarla. */
export type AgentPerson = { access: Access; policies: AutonomyPolicies };

/** Entre que vence el tiempo del proceso y muere de verdad. */
const TOKEN_MARGIN_MS = 60_000;

/** Con qué identidad corre cada `claude -p`: chat, paso de un plan o ejecución programada. */
@Injectable()
export class AgentIdentity {
  constructor(
    private readonly access: AccessService,
    private readonly settings: SystemSettingsService,
  ) {}

  /** Leída de la base ahora. Null si no hay persona o ya no puede usar el asistente. */
  async of(who: Who): Promise<AgentPerson | null> {
    if (!who.userId) return null;
    const access = await this.access.load({ tenantId: who.tenantId, userId: who.userId }, 'plugin');
    if (!access?.permissions.has('ia.usar')) return null;
    return { access, policies: (await this.settings.get(who.tenantId)).autonomyPolicies };
  }

  /** El plugin lo lee una vez, al arrancar: dura lo que puede durar el proceso (`timeoutMs`) y un margen. */
  token(person: AgentPerson, run: { sessionId: string; scope: string; runId: string }, timeoutMs: number): Promise<string> {
    return this.access.signAgentToken(person.access, run, timeoutMs + TOKEN_MARGIN_MS);
  }

  /** Para una ejecución con web y sin tools: cuenta sus búsquedas y no puede llamar a nada más. */
  searchToken(person: AgentPerson, run: { sessionId: string; scope: string; runId: string }, timeoutMs: number): Promise<string> {
    return this.access.signSearchToken(person.access, run, timeoutMs + TOKEN_MARGIN_MS);
  }
}
