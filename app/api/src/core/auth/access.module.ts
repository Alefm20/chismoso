import { Module } from '@nestjs/common';
import { AccessService } from './access.service.js';

/** Aparte de AuthModule para que el trabajador, que no atiende HTTP, también lo use. */
@Module({ providers: [AccessService], exports: [AccessService] })
export class AccessModule {}
