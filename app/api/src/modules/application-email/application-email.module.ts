import { Module } from '@nestjs/common';
import { ApplicationsModule } from '../applications/applications.module.js';
import { DraftsModule } from '../drafts/drafts.module.js';
import { SendGuardModule } from '../communications/send-guard.module.js';
import { ProfileModule } from '../profile/profile.module.js';
import { ApplicationEmailController, DraftEmailPreviewController } from './application-email.controller.js';
import { ApplicationEmailService } from './application-email.service.js';

// Aparte de ApplicationsModule: SendGuardModule (instantánea del borrador) ya importa ApplicationsModule.
@Module({
  imports: [ApplicationsModule, DraftsModule, SendGuardModule, ProfileModule],
  controllers: [ApplicationEmailController, DraftEmailPreviewController],
  providers: [ApplicationEmailService],
  exports: [ApplicationEmailService],
})
export class ApplicationEmailModule {}
