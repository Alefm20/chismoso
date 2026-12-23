import { SystemSettingsModule } from '../../core/system-settings/system-settings.module.js';
import { Module } from '@nestjs/common';
import { AssessmentsModule } from '../assessments/assessments.module.js';
import { CompaniesModule } from '../companies/companies.module.js';
import { CompanyTargetsController } from './company-targets.controller.js';
import { CompanyTargetsService } from './company-targets.service.js';
import { CompanyOutreachService } from './company-outreach.service.js';
import { DraftsModule } from '../drafts/drafts.module.js';
import { DoNotContactModule } from '../do-not-contact/do-not-contact.module.js';

@Module({
  imports: [SystemSettingsModule, AssessmentsModule, CompaniesModule, DraftsModule, DoNotContactModule],
  controllers: [CompanyTargetsController],
  providers: [CompanyTargetsService, CompanyOutreachService],
  exports: [CompanyTargetsService],
})
export class CompanyTargetsModule {}
