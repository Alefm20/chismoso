// Acceso global. El orden de los guards importa: clave de cliente (origen),
// sesión y empresa, permiso.
import { Global, Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { HttpExceptionFilter } from '../errors/http-exception.filter.js';
import { IamModule } from '../iam/iam.module.js';
import { AccessModule } from './access.module.js';
import { AuthController } from './auth.controller.js';
import { AuthGuard } from './auth.guard.js';
import { AuthService } from './auth.service.js';
import { ClientKeyGuard } from './client-key.guard.js';
import { PermissionGuard } from './permission.guard.js';

@Global()
@Module({
  imports: [IamModule, AccessModule],
  controllers: [AuthController],
  providers: [
    AuthService,
    { provide: APP_GUARD, useClass: ClientKeyGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_GUARD, useClass: PermissionGuard },
    { provide: APP_FILTER, useClass: HttpExceptionFilter },
  ],
  exports: [AuthService, AccessModule],
})
export class AuthModule {}
