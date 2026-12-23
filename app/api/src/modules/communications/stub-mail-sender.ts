import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { MailSendInput, MailSendResult, MailSender } from './mail-sender.js';

// UNK: sustituir por Gmail API (OAuth) real según DEC-015; de momento simula
// el envío para que el resto del dominio (Approval, CommunicationEvent) sea
// verificable sin credenciales externas.
@Injectable()
export class StubMailSender implements MailSender {
  async send(_input: MailSendInput): Promise<MailSendResult> {
    void _input;
    return { providerMessageId: `stub-${randomUUID()}` };
  }
}
