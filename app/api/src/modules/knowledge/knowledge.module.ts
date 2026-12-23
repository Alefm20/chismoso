import { Global, Module } from '@nestjs/common';
import { ContextBuilder } from './context-builder.js';
import { KnowledgeQueryService } from './knowledge-query.service.js';
import { KnowledgeController } from './knowledge.controller.js';
import { KnowledgeExtractorWorker } from './knowledge-extractor-worker.service.js';
import { KnowledgeLedger } from './knowledge.ledger.js';
import { GraphSync } from './graph-sync.service.js';
import { KnowledgeProjector } from './knowledge.projector.js';
import { MarketProjector } from './market.projector.js';
import { KnowledgeService } from './knowledge.service.js';

// Global como AuditModule: proyección, ledger y asistente escriben en el
// cerebro desde módulos distintos.
@Global()
@Module({
  controllers: [KnowledgeController],
  providers: [KnowledgeService, GraphSync, MarketProjector, KnowledgeProjector, KnowledgeLedger, KnowledgeQueryService, ContextBuilder],
  exports: [KnowledgeService, KnowledgeProjector, KnowledgeLedger, ContextBuilder],
})
export class KnowledgeModule {}

// Solo el proceso worker programa el extractor (el API no corre crons).
@Module({ providers: [KnowledgeExtractorWorker] })
export class KnowledgeWorkerModule {}
