import { AGENTS_ACTIONS } from './actions/agents.actions.js';
import { CATALOG_ACTIONS } from './actions/catalog.actions.js';
import { COLLECTION_ACTIONS } from './actions/collection.actions.js';
import { FX_ACTIONS } from './actions/fx.actions.js';
import { GENERAL_ACTIONS } from './actions/general.actions.js';
import { MARKET_ACTIONS } from './actions/market.actions.js';
import { RECIPES_ACTIONS } from './actions/recipes.actions.js';
import { STORE_ACTIONS } from './actions/store.actions.js';
import { STUDY_ACTIONS } from './actions/study.actions.js';
import type { ProposalAction } from './actions/proposal-action.js';

export type { ProposalAction, ProposalContext, ProposalRisk } from './actions/proposal-action.js';

// Registro común: cada dominio declara sus acciones en actions/<dominio>.actions.ts.
export const PROPOSAL_ACTIONS = {
  ...GENERAL_ACTIONS,
  ...AGENTS_ACTIONS,
  ...CATALOG_ACTIONS,
  ...COLLECTION_ACTIONS,
  ...FX_ACTIONS,
  ...MARKET_ACTIONS,
  ...RECIPES_ACTIONS,
  ...STORE_ACTIONS,
  ...STUDY_ACTIONS,
};

export type ProposalActionName = keyof typeof PROPOSAL_ACTIONS;

export const PROPOSAL_ACTION_NAMES = Object.keys(PROPOSAL_ACTIONS) as [ProposalActionName, ...ProposalActionName[]];

export function proposalAction(name: string): ProposalAction<unknown> | undefined {
  return Object.hasOwn(PROPOSAL_ACTIONS, name) ? (PROPOSAL_ACTIONS as Record<string, ProposalAction<unknown>>)[name] : undefined;
}
