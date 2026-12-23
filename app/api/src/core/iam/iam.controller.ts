// Rutas de la sesión y del tenant activo: /me, /tenant, /users,
// /roles y /permissions. Cada ruta declara su permiso (PermissionRegistry).
import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post } from '@nestjs/common';
import { ApiBody, ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { z } from 'zod';
import { Audit } from '../audit/audit.interceptor.js';
import { AuthService } from '../auth/auth.service.js';
import { RequirePermission, SessionOnly, WebOnly } from '../auth/decorators.js';
import { zodBodySchema } from '../common/zod-openapi.js';
import { AppZodPipe } from '../common/zod-validation.pipe.js';
import { Ctx, type RequestCtx } from '../context/request-context.js';
import {
  ChangePasswordSchema,
  CreatedInvitationSchema,
  CreateRoleSchema,
  InviteSchema,
  MeSchema,
  OkSchema,
  PasswordChangedSchema,
  PasswordResetLinkSchema,
  PermissionsSchema,
  RoleSchema,
  RolesSchema,
  TenantSchema,
  UpdateMemberSchema,
  UpdateRoleSchema,
  UpdateTenantSchema,
  UsersSchema,
} from './iam.schemas.js';
import { IamService, RESET_LINK_ACTION } from './iam.service.js';

const MemberChangeSchema = zodBodySchema(UpdateMemberSchema);

@ApiTags('me')
@Controller('me')
export class MeController {
  constructor(
    private readonly iam: IamService,
    private readonly auth: AuthService,
  ) {}

  @Get()
  @SessionOnly()
  @ApiOkResponse({ schema: zodBodySchema(MeSchema) })
  me(@Ctx() ctx: RequestCtx) {
    return this.iam.me(ctx);
  }

  // Cierra todas las sesiones, también esta: la web renueva su cookie con la
  // sessionVersion de la respuesta.
  @Post('password')
  @HttpCode(200)
  @SessionOnly()
  @WebOnly()
  @ApiBody({ schema: zodBodySchema(ChangePasswordSchema) })
  @ApiOkResponse({ schema: zodBodySchema(PasswordChangedSchema) })
  async changePassword(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(ChangePasswordSchema)) body: z.infer<typeof ChangePasswordSchema>) {
    return { ok: true as const, sessionVersion: await this.auth.changePassword(ctx, body.currentPassword, body.newPassword, body.ip) };
  }
}

@ApiTags('tenant')
@Controller('tenant')
export class TenantController {
  constructor(private readonly iam: IamService) {}

  @Get()
  @RequirePermission('empresa.ver')
  @ApiOkResponse({ schema: zodBodySchema(TenantSchema) })
  get(@Ctx() ctx: RequestCtx) {
    return this.iam.getTenant(ctx);
  }

  @Patch()
  @RequirePermission('empresa.editar')
  @Audit('empresa.editar', 'tenant')
  @ApiBody({ schema: zodBodySchema(UpdateTenantSchema) })
  @ApiOkResponse({ schema: zodBodySchema(TenantSchema) })
  update(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(UpdateTenantSchema)) body: z.infer<typeof UpdateTenantSchema>) {
    return this.iam.updateTenant(ctx, body);
  }
}

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(private readonly iam: IamService) {}

  @Get()
  @RequirePermission('usuarios.ver')
  @ApiOkResponse({ schema: zodBodySchema(UsersSchema) })
  list(@Ctx() ctx: RequestCtx) {
    return this.iam.listUsers(ctx);
  }

  @Post('invitations')
  @RequirePermission('usuarios.gestionar')
  @Audit('usuarios.invitar', 'invitation')
  @ApiBody({ schema: zodBodySchema(InviteSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(CreatedInvitationSchema) })
  invite(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(InviteSchema)) body: z.infer<typeof InviteSchema>) {
    return this.iam.invite(ctx, body.email, body.roleId);
  }

  @Delete('invitations/:id')
  @RequirePermission('usuarios.gestionar')
  @Audit('usuarios.retirar_invitacion', 'invitation')
  @ApiOkResponse({ schema: zodBodySchema(OkSchema) })
  revokeInvitation(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.iam.revokeInvitation(ctx, id);
  }

  @Patch(':id')
  @RequirePermission('usuarios.gestionar')
  @Audit('usuarios.editar', 'membership')
  @ApiBody({ schema: MemberChangeSchema })
  @ApiOkResponse({ schema: zodBodySchema(UsersSchema.shape.members.element.pick({ userId: true, roleId: true, roleName: true, status: true })) })
  update(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(UpdateMemberSchema)) body: z.infer<typeof UpdateMemberSchema>) {
    return this.iam.updateMember(ctx, id, body);
  }

  @Post(':id/password-reset')
  @RequirePermission('usuarios.gestionar')
  @Audit(RESET_LINK_ACTION, 'user')
  @ApiCreatedResponse({ schema: zodBodySchema(PasswordResetLinkSchema) })
  passwordReset(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.iam.passwordResetLink(ctx, id);
  }
}

@ApiTags('roles')
@Controller('roles')
export class RolesController {
  constructor(private readonly iam: IamService) {}

  @Get()
  @RequirePermission('roles.ver')
  @ApiOkResponse({ schema: zodBodySchema(RolesSchema) })
  list(@Ctx() ctx: RequestCtx) {
    return this.iam.listRoles(ctx);
  }

  @Post()
  @RequirePermission('roles.gestionar')
  @Audit('roles.crear', 'role')
  @ApiBody({ schema: zodBodySchema(CreateRoleSchema) })
  @ApiCreatedResponse({ schema: zodBodySchema(RoleSchema) })
  create(@Ctx() ctx: RequestCtx, @Body(new AppZodPipe(CreateRoleSchema)) body: z.infer<typeof CreateRoleSchema>) {
    return this.iam.createRole(ctx, body);
  }

  @Patch(':id')
  @RequirePermission('roles.gestionar')
  @Audit('roles.editar', 'role')
  @ApiBody({ schema: zodBodySchema(UpdateRoleSchema) })
  @ApiOkResponse({ schema: zodBodySchema(RoleSchema) })
  update(@Ctx() ctx: RequestCtx, @Param('id') id: string, @Body(new AppZodPipe(UpdateRoleSchema)) body: z.infer<typeof UpdateRoleSchema>) {
    return this.iam.updateRole(ctx, id, body);
  }

  @Delete(':id')
  @RequirePermission('roles.gestionar')
  @Audit('roles.archivar', 'role')
  @ApiOkResponse({ schema: zodBodySchema(OkSchema) })
  remove(@Ctx() ctx: RequestCtx, @Param('id') id: string) {
    return this.iam.deleteRole(ctx, id);
  }
}

@ApiTags('permissions')
@Controller('permissions')
export class PermissionsController {
  constructor(private readonly iam: IamService) {}

  @Get()
  @RequirePermission('roles.ver')
  @ApiOkResponse({ schema: zodBodySchema(PermissionsSchema) })
  list(@Ctx() ctx: RequestCtx) {
    return this.iam.listPermissions(ctx);
  }
}
