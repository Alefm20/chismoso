import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditService } from '../../../core/audit/audit.service.js';
import { requirePerson, type Viewer } from '../../../core/context/identity.js';
import { TenantDb } from '../../../core/prisma/tenant-db.js';
import { sanitizePhoto } from './photo-sanitize.js';
import { cleanName, detectType, EXTENSIONS, type AttachmentFile, type AttachmentMime } from './attachment-input.js';

export const MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const MAX_ATTACHMENTS = 4;
const UUID = /^[0-9a-f-]{36}$/i;

// Archivos que la persona adjunta en una conversación. Viven en una
// carpeta por conversación y se borran con ella. Solo los alcanza su dueña.
@Injectable()
export class AttachmentsService {
  private readonly dir: string;

  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    config: ConfigService,
  ) {
    this.dir = join(resolve(config.get<string>('RESUME_STORAGE_DIR') ?? './storage/resumes'), 'attachments');
  }

  private path(sessionId: string, id: string, mime: AttachmentMime) {
    return join(this.dir, sessionId, `${id}.${EXTENSIONS[mime]}`);
  }

  async add(viewer: Viewer, sessionId: string, original: string, content: Buffer) {
    const userId = requirePerson(viewer);
    const session = await this.db.run(viewer.tenantId, (tx) =>
      tx.assistantSession.findFirst({ where: { id: sessionId, userId }, select: { id: true } }),
    );
    if (!session) throw new NotFoundException('sesión no encontrada');
    const name = cleanName(original);
    const mime = detectType(content, name);
    if (!mime) throw new BadRequestException('solo se admiten imágenes JPEG o PNG, PDF y texto (.txt, .md)');
    // Las imágenes se guardan sin metadatos (ubicación, cámara…).
    const data = mime.startsWith('image/') ? sanitizePhoto(content).data : content;
    const id = randomUUID();
    await mkdir(join(this.dir, sessionId), { recursive: true });
    await writeFile(this.path(sessionId, id, mime), data);
    const sizeBytes = data.byteLength;
    const hash = createHash('sha256').update(data).digest('hex');
    await this.db.run(viewer.tenantId, async (tx) => {
      await tx.assistantAttachment.create({ data: { id, sessionId, name, mime, sizeBytes, hash } });
      await this.audit.record({
        tenantId: viewer.tenantId,
        userId,
        actorType: 'PERSON',
        actorId: userId,
        action: 'assistant.attachment.added',
        entityType: 'AssistantAttachment',
        entityId: id,
        after: { sessionId, mime, sizeBytes, hash },
      }, tx);
    });
    return { id, name, mime, sizeBytes };
  }

  /** Los adjuntos pedidos, en orden. Solo los de esa conversación. */
  async load(viewer: Viewer, sessionId: string, ids: string[]): Promise<AttachmentFile[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.run(viewer.tenantId, (tx) =>
      tx.assistantAttachment.findMany({ where: { sessionId, session: { userId: requirePerson(viewer) }, id: { in: ids } } }),
    );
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
