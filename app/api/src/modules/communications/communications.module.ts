import { Module } from '@nestjs/common';
import { ApplicationsModule } from '../applications/applications.module.js';
import { ApprovalsModule } from '../approvals/approvals.module.js';
import { DoNotContactModule } from '../do-not-contact/do-not-contact.module.js';
import { InterviewsModule } from '../interviews/interviews.module.js';
import { DraftsModule } from '../drafts/drafts.module.js';
import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { MailAuthModule } from '../mail-auth/mail-auth.module.js';
import { SendGuardModule } from './send-guard.module.js';
import { MailAuthService } from '../mail-auth/mail-auth.service.js';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { CommunicationsController } from './communications.controller.js';
import { CommunicationsService } from './communications.service.js';
import { GmailMailSender } from './gmail-mail-sender.js';
import { MailContactsService } from './mail-contacts.service.js';
import { MailboxController } from './mailbox.controller.js';
import { MailboxService } from './mailbox.service.js';
import { MAIL_SENDER, type MailSender } from './mail-sender.js';
import { MailSyncWorkerService } from './mail-sync-worker.service.js';
import { MailSyncService } from './mail-sync.service.js';
import { SendExecutor } from './send-executor.js';
import { SendAttemptsController } from './send-attempts.controller.js';
import { SendQueueController } from './send-queue.controller.js';
import { SendQueueService } from './send-queue.service.js';
import { SendQueueWorkerService } from './send-queue-worker.service.js';
import { StubMailSender } from './stub-mail-sender.js';

// Gmail si GOOGLE_* y MAIL_TOKEN_ENC_KEY están configurados; si no (tests,
// entornos sin credenciales), el stub.
export function selectMailSender(
  prisma: PrismaService,
  mailAuth: MailAuthService,
): MailSender {
  return mailAuth.isConfigured()
    ? new GmailMailSender(prisma, mailAuth)
    : new StubMailSender();
}

@Module({
  imports: [DraftsModule, ApprovalsModule, ApplicationsModule, MailAuthModule, SendGuardModule, SystemSettingsModule, DoNotContactModule, InterviewsModule],
  controllers: [CommunicationsController, SendQueueController, SendAttemptsController, MailboxController],
  providers: [
    CommunicationsService,
    SendExecutor,
    SendQueueService,
    MailContactsService,
    MailSyncService,
    MailboxService,
    {
      provide: MAIL_SENDER,
      useFactory: selectMailSender,
      inject: [PrismaService, MailAuthService],
    },
  ],
  exports: [CommunicationsService, MailContactsService, MailSyncService],
})
export class CommunicationsModule {}

// Solo lo importa WorkerModule (necesita ScheduleModule.forRoot()).
@Module({
  imports: [MailAuthModule, ApplicationsModule, DoNotContactModule, SystemSettingsModule, InterviewsModule],
  providers: [MailContactsService, MailSyncService, MailSyncWorkerService],
})
export class MailSyncWorkerModule {}

// Solo lo importa WorkerModule: el cron de la cola de envíos diferidos (B1-S3).
@Module({
  imports: [MailAuthModule, ApplicationsModule, SendGuardModule, SystemSettingsModule],
  providers: [
    SendExecutor,
    SendQueueService,
    SendQueueWorkerService,
    {
      provide: MAIL_SENDER,
      useFactory: selectMailSender,
      inject: [PrismaService, MailAuthService],
    },
  ],
})
export class SendQueueWorkerModule {}
