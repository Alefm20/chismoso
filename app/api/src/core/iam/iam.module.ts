// Sesión (/me), empresa, usuarios, roles y permisos.
import { Module } from '@nestjs/common';
import { IamService } from './iam.service.js';
import { MeController, PermissionsController, RolesController, TenantController, UsersController } from './iam.controller.js';

@Module({
  controllers: [MeController, TenantController, UsersController, RolesController, PermissionsController],
  providers: [IamService],
})
export class IamModule {}
