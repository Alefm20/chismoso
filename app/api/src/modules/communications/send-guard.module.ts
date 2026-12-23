import { Module } from '@nestjs/common';
import { DoNotContactModule } from '../do-not-contact/do-not-contact.module.js';
import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { ApplicationsModule } from '../applications/applications.module.js';
import { ProfileModule } from '../profile/profile.module.js';
import { DraftSnapshotService } from './draft-snapshot.service.js';
import { SendGuard } from './send-guard.js';

// Aparte de CommunicationsModule para que ApprovalsModule (verify) y
// CommunicationsModule (send) compartan la misma guardia sin importarse en círculo.
@Module({
  imports: [DoNotContactModule, SystemSettingsModule, ApplicationsModule, ProfileModule],
  providers: [SendGuard, DraftSnapshotService],
  exports: [SendGuard, DraftSnapshotService],
})
export class SendGuardModule {}
