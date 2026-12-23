import { Module } from '@nestjs/common';
import { CompaniesModule } from '../companies/companies.module.js';
import { AssessmentsModule } from '../assessments/assessments.module.js';
import { OpportunitiesController } from './opportunities.controller.js';
import { OpportunitiesService } from './opportunities.service.js';

@Module({
  imports: [CompaniesModule, AssessmentsModule],
  controllers: [OpportunitiesController],
  providers: [OpportunitiesService],
  exports: [OpportunitiesService],
})
export class OpportunitiesModule {}
