import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../../../core/audit/audit.service.js';
import type { ClientName } from '../../../core/auth/client-key.guard.js';
import { PrismaService } from '../../../core/prisma/prisma.service.js';
import { sanitizePhoto } from '../../profile/photo-sanitize.js';
import { cleanName, detectType, EXTENSIONS, type AttachmentFile, type AttachmentMime } from './attachment-input.js';

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS = 4;
const UUID = /^[0-9a-f-]{36}$/i;

// Archivos que la persona adjunta en una conversación. Viven junto a los CV, en
// una carpeta por conversación, y se borran con ella.
@Injectable()
export class AttachmentsService {
  private readonly dir: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.dir = join(resolve(config.get<string>('RESUME_STORAGE_DIR') ?? './storage/resumes'), 'attachments');
  }

  private path(sessionId: string, id: string, mime: AttachmentMime) {
    return join(this.dir, sessionId, `${id}.${EXTENSIONS[mime]}`);
  }

  async add(sessionId: string, original: string, content: Buffer, client: ClientName) {
    const session = await this.prisma.assistantSession.findUnique({ where: { id: sessionId } });
    if (!session) throw new NotFoundException('sesión no encontrada');
    const name = cleanName(original);
    const mime = detectType(content, name);
    if (!mime) throw new BadRequestException('solo se admiten imágenes JPEG o PNG, PDF y texto (.txt, .md)');
    // Las imágenes se guardan sin metadatos (ubicación, cámara…).
    const data = mime.startsWith('image/') ? sanitizePhoto(content).data : content;
    const id = randomUUID();
    await mkdir(join(this.dir, sessionId), { recursive: true });
    await writeFile(this.path(sessionId, id, mime), data);
    const row = await this.prisma.assistantAttachment.create({
      data: { id, sessionId, name, mime, sizeBytes: data.byteLength, hash: createHash('sha256').update(data).digest('hex') },
    });
    await this.audit.record({
      actorType: 'PERSON',
      actorId: client,
      action: 'assistant.attachment.added',
      entityType: 'AssistantAttachment',
      entityId: id,
      after: { sessionId, mime, sizeBytes: row.sizeBytes, hash: row.hash },
    });
    return { id, name, mime, sizeBytes: row.sizeBytes };
  }

  /** Los adjuntos pedidos, en orden. Solo los de esa conversación. */
  async load(sessionId: string, ids: string[]): Promise<AttachmentFile[]> {
    if (ids.length === 0) return [];
    const rows = await this.prisma.assistantAttachment.findMany({ where: { sessionId, id: { in: ids } } });
    return Promise.all(
      ids.map(async (id) => {
        const row = rows.find((r) => r.id === id);
        if (!row) throw new NotFoundException('adjunto no encontrado en esta conversación');
        const mime = row.mime as AttachmentMime;
        return { id, name: row.name, mime, data: await readFile(this.path(sessionId, id, mime)) };
      }),
    );
  }

  async removeSessionFiles(sessionId: string) {
    if (UUID.test(sessionId)) await rm(join(this.dir, sessionId), { recursive: true, force: true });
  }
}
