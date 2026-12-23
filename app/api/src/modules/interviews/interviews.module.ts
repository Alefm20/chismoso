import { Module } from '@nestjs/common';
import { DraftsModule } from '../drafts/drafts.module.js';
import { InterviewsController } from './interviews.controller.js';
import { InterviewPrepService } from './interview-prep.service.js';
import { InterviewProposalsService } from './interview-proposals.service.js';
import { InterviewRemindersWorkerService } from './interview-reminders.worker.js';
import { InterviewThankYouService } from './interview-thank-you.service.js';
import { InterviewsService } from './interviews.service.js';

@Module({
  imports: [DraftsModule],
  controllers: [InterviewsController],
  providers: [InterviewsService, InterviewProposalsService, InterviewPrepService, InterviewThankYouService],
  exports: [InterviewsService, InterviewProposalsService],
})
export class InterviewsModule {}

// Solo lo importa WorkerModule (necesita ScheduleModule.forRoot()): recordatorios (AC5).
@Module({
  providers: [InterviewRemindersWorkerService],
})
export class InterviewRemindersWorkerModule {}
