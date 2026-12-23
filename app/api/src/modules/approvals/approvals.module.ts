import { Module } from '@nestjs/common';
import { DraftsModule } from '../drafts/drafts.module.js';
import { SendGuardModule } from '../communications/send-guard.module.js';
import { ApprovalsController } from './approvals.controller.js';
import { ApprovalsService } from './approvals.service.js';

@Module({
  imports: [DraftsModule, SendGuardModule],
  controllers: [ApprovalsController],
  providers: [ApprovalsService],
  exports: [ApprovalsService],
})
export class ApprovalsModule {}
