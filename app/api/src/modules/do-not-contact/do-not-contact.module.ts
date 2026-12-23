import { Module } from '@nestjs/common';
import { DoNotContactController } from './do-not-contact.controller.js';
import { DoNotContactService } from './do-not-contact.service.js';

@Module({
  controllers: [DoNotContactController],
  providers: [DoNotContactService],
  exports: [DoNotContactService],
})
export class DoNotContactModule {}
