import { Module } from '@nestjs/common';
import { MailAuthController } from './mail-auth.controller.js';
import { MailAuthService } from './mail-auth.service.js';

@Module({
  controllers: [MailAuthController],
  providers: [MailAuthService],
  exports: [MailAuthService],
})
export class MailAuthModule {}
