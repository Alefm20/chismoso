// Rutas de la sesión. Las llama el servidor de la web (Auth.js y sus acciones),
// nunca el plugin: todas llevan @WebOnly. Sin sesión de persona salvo logout.
import { Body, Controller, Get, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiAcceptedResponse, ApiBody, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { z } from 'zod';
import { zodBodySchema } from '../common/zod-openapi.js';
import { AppZodPipe } from '../common/zod-validation.pipe.js';
import { Ctx, type RequestCtx } from '../context/request-context.js';
import { AuthService } from './auth.service.js';
import { SessionOnly, WebOnly } from './decorators.js';
import { Public } from './public.decorator.js';

const Email = z.email().max(254).transform((e) => e.trim().toLowerCase());
export const Password = z.string().min(8, 'La contraseña debe tener al menos 8 caracteres').max(200);

export const LoginSchema = z.object({
  email: Email,
  password: z.string().min(1).max(200),
  /** IP del navegador según la web, solo si la recibe de un proxy de confianza. */
  ip: z.string().max(64).optional(),
});
export const UserTenantSchema = z.object({
  tenantId: z.string(),
  name: z.string(),
  slug: z.string(),
  roleId: z.string(),
  roleKey: z.string(),
  roleName: z.string(),
});
export const LoginResponse = z.object({
  user: z.object({ id: z.string(), email: z.string(), name: z.string().nullable(), sessionVersion: z.number().int() }),
  tenants: z.array(UserTenantSchema),
});
export const PasswordResetSchema = z.object({ email: Email });
export const PasswordResetConfirmSchema = z.object({ token: z.string().min(10).max(200), password: Password });
export const AcceptInvitationSchema = z.object({
  token: z.string().min(10).max(200),
  name: z.string().trim().min(1).max(120).optional(),
  password: Password.optional(),
});
const OkSchema = z.object({ ok: z.literal(true) });
const InvitationPreviewSchema = z.object({
  email: z.string(),
  tenantName: z.string(),
  roleName: z.string(),
  expired: z.boolean(),
  used: z.boolean(),
  userExists: z.boolean(),
});
const AcceptInvitationResponse = z.object({ tenantId: z.string(), userCreated: z.boolean() });

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  // Comprueba las credenciales; la cookie de sesión la emite Auth.js en la web con
  // { userId, v: 1, sv: sessionVersion }.
  @Post('login')
  @HttpCode(200)
  @Public()
  @WebOnly()
  @ApiBody({ schema: zodBodySchema(LoginSchema) })
  @ApiOkResponse({ schema: zodBodySchema(LoginResponse) })
  login(@Body(new AppZodPipe(LoginSchema)) body: z.infer<typeof LoginSchema>, @Req() req: Request) {
    return this.auth.login(body.email, body.password, body.ip, req.ip ?? null);
  }

  // Invalida todas las sesiones de la persona, en todos sus dispositivos.
  @Post('logout')
  @HttpCode(200)
  @SessionOnly()
  @WebOnly()
  @ApiOkResponse({ schema: zodBodySchema(OkSchema) })
  async logout(@Ctx() ctx: RequestCtx) {
    await this.auth.logout(ctx);
    return { ok: true as const };
  }

  // No crea ningún enlace: deja la petición en la auditoría para quien gestiona
  // usuarios, que lo genera con POST /users/:id/password-reset.
  @Post('password-reset')
  @HttpCode(202)
  @Public()
  @WebOnly()
  @ApiBody({ schema: zodBodySchema(PasswordResetSchema) })
  @ApiAcceptedResponse({ schema: zodBodySchema(OkSchema) })
  passwordReset(@Body(new AppZodPipe(PasswordResetSchema)) body: z.infer<typeof PasswordResetSchema>) {
    // Misma respuesta, y sin esperar, exista o no el correo.
    this.auth.requestPasswordResetInBackground(body.email);
    return { ok: true as const };
  }

  @Post('password-reset/confirm')
  @HttpCode(200)
  @Public()
  @WebOnly()
  @ApiBody({ schema: zodBodySchema(PasswordResetConfirmSchema) })
  @ApiOkResponse({ schema: zodBodySchema(OkSchema) })
  async passwordResetConfirm(@Body(new AppZodPipe(PasswordResetConfirmSchema)) body: z.infer<typeof PasswordResetConfirmSchema>) {
    await this.auth.confirmPasswordReset(body.token, body.password);
    return { ok: true as const };
  }

  @Get('invitations/:token')
  @Public()
  @WebOnly()
  @ApiOkResponse({ schema: zodBodySchema(InvitationPreviewSchema) })
  invitationPreview(@Param('token') token: string) {
    return this.auth.invitationPreview(token);
  }

  @Post('invitations/accept')
  @HttpCode(200)
  @Public()
  @WebOnly()
  @ApiBody({ schema: zodBodySchema(AcceptInvitationSchema) })
  @ApiOkResponse({ schema: zodBodySchema(AcceptInvitationResponse) })
  acceptInvitation(@Body(new AppZodPipe(AcceptInvitationSchema)) body: z.infer<typeof AcceptInvitationSchema>) {
    return this.auth.acceptInvitation(body.token, body.name, body.password);
  }
}
