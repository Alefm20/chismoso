import {
  Controller,
  ForbiddenException,
  Get,
  Query,
  Req,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { Public } from '../../core/auth/public.decorator.js';
import { MailAuthService } from './mail-auth.service.js';

@ApiTags('mail')
@Controller('mail')
export class MailAuthController {
  constructor(private readonly mailAuth: MailAuthService) {}

  // Solo la persona (cliente web) conecta el correo; el plugin no (DEC-016).
  @Get('oauth/start')
  // Devuelve la URL; el dashboard (server action con X-Client-Key) redirige el navegador.
  start(@Req() req: Request) {
    if (req.client !== 'web')
      throw new ForbiddenException('only the dashboard can connect Gmail');
    return { url: this.mailAuth.buildConsentUrl() };
  }

  // Google redirige aquí sin X-Client-Key: la protección es el state de un solo uso.
  @Public()
  @Get('oauth/callback')
  async callback(
    @Query('code') code: string | undefined,
    @Query('state') state: string | undefined,
    @Query('error') error: string | undefined,
  ) {
    return this.mailAuth.handleCallback(code, state, error);
  }

  @Get('status')
  async status() {
    return this.mailAuth.status();
  }
}
