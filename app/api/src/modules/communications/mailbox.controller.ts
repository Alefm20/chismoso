import { Body, Controller, ForbiddenException, Get, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { ZodApiQuery, zodBodySchema } from '../../core/common/zod-openapi.js';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { MailboxService } from './mailbox.service.js';
import {
  listMailContactsQuerySchema,
  listMailMessagesQuerySchema,
  mailContactDetailSchema,
  mailContactsPageSchema,
  mailMessageDetailSchema,
  mailMessagesPageSchema,
  mailMessageSummarySchema,
  mailSyncResultSchema,
  markReadSchema,
  type ListMailContactsQuery,
  type ListMailMessagesQuery,
  type MarkReadInput,
} from './mailbox.schemas.js';

// Bandeja de correo (DEC-048/DEC-050). Comparte prefijo /mail con MailAuthController.
@ApiTags('mail')
@Controller('mail')
export class MailboxController {
  constructor(private readonly mailbox: MailboxService) {}

  @Get('contacts')
  @ZodApiQuery(listMailContactsQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(mailContactsPageSchema) })
  async listContacts(
    @Query(new ZodValidationPipe(listMailContactsQuerySchema)) query: ListMailContactsQuery,
  ) {
    return this.mailbox.listContacts(query);
  }

  @Get('contacts/:id')
  @ApiOkResponse({ schema: zodBodySchema(mailContactDetailSchema) })
  async getContact(@Param('id') id: string) {
    return this.mailbox.getContact(id);
  }

  @Get('contacts/:id/messages')
  @ZodApiQuery(listMailMessagesQuerySchema)
  @ApiOkResponse({ schema: zodBodySchema(mailMessagesPageSchema) })
  async listMessages(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(listMailMessagesQuerySchema)) query: ListMailMessagesQuery,
  ) {
    return this.mailbox.listMessages(id, query);
  }

  @Get('messages/:id')
  @ApiOkResponse({ schema: zodBodySchema(mailMessageDetailSchema) })
  async getMessage(@Param('id') id: string) {
    return this.mailbox.getMessage(id);
  }

  @Patch('messages/:id/read')
  @ApiBody({ schema: zodBodySchema(markReadSchema) })
  @ApiOkResponse({ schema: zodBodySchema(mailMessageSummarySchema) })
  async markRead(
    @Param('id') id: string,
    @Body(new ZodValidationPipe(markReadSchema)) body: MarkReadInput,
  ) {
    return this.mailbox.markRead(id, body.read);
  }

  // Solo el dashboard. 409 si ya hay un sync en curso en ESTE proceso (el
  // lock no cubre el worker, que corre en otro proceso).
  @Post('sync')
  @ApiOkResponse({ schema: zodBodySchema(mailSyncResultSchema) })
  async sync(@Req() req: Request) {
    if ((req.client ?? 'web') !== 'web') throw new ForbiddenException('only the dashboard can trigger a mail sync');
    return this.mailbox.sync();
  }
}
