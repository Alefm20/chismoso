import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ClientKeyGuard } from './client-key.guard.js';

@Module({
  providers: [{ provide: APP_GUARD, useClass: ClientKeyGuard }],
})
export class AuthModule {}
