import { remoteOkConnector } from './remoteok.js';
import { arbeitnowConnector } from './arbeitnow.js';
import { jobicyConnector } from './jobicy.js';
import { weWorkRemotelyConnector } from './weworkremotely.js';
import { himalayasConnector } from './himalayas.js';
import { getOnBoardConnector } from './getonboard.js';
import { remotiveConnector } from './remotive.js';
import { hnWhoIsHiringConnector } from './hn-whoishiring.js';
import { atsConnector } from './ats.js';
import { workingNomadsConnector } from './workingnomads.js';
import { tecnoempleoConnector } from './maxun.js';
import type { SourceConnector } from './types.js';

export const SOURCE_CONNECTORS: SourceConnector[] = [
  remoteOkConnector,
  arbeitnowConnector,
  jobicyConnector,
  weWorkRemotelyConnector,
  himalayasConnector,
  getOnBoardConnector,
  remotiveConnector,
  hnWhoIsHiringConnector,
  workingNomadsConnector,
  tecnoempleoConnector,
  atsConnector,
];

export function findConnectorBySourceName(name: string): SourceConnector | undefined {
  return SOURCE_CONNECTORS.find((c) => c.sourceName === name);
}

export type { SourceConnector, ConnectorOpportunity } from './types.js';
