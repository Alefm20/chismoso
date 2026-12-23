import { Module } from '@nestjs/common';
import { ApplicationsController } from './applications.controller.js';
import { ProfileModule } from '../profile/profile.module.js';
import { ApplicationPackageService } from './application-package.service.js';
import { ApplicationsService } from './applications.service.js';

@Module({
  imports: [ProfileModule],
  controllers: [ApplicationsController],
  providers: [ApplicationsService, ApplicationPackageService],
  exports: [ApplicationsService, ApplicationPackageService],
})
export class ApplicationsModule {}
