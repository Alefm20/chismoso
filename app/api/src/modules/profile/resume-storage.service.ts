import { createHash } from 'node:crypto';
import { mkdir, writeFile, readFile, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

// DEC-030: filesystem local, la BD solo guarda ruta relativa + hash.
@Injectable()
export class ResumeStorageService {
  private readonly dir: string;

  constructor(config: ConfigService) {
    this.dir = resolve(config.get<string>('RESUME_STORAGE_DIR') ?? './storage/resumes');
  }

  async save(buffer: Buffer, format: string) {
    const hash = createHash('sha256').update(buffer).digest('hex');
    await mkdir(this.dir, { recursive: true });
    const relativePath = `${hash}.${format}`;
    await writeFile(join(this.dir, relativePath), buffer);
    return { relativePath, hash };
  }

  async read(relativePath: string): Promise<Buffer> {
    return readFile(join(this.dir, relativePath));
  }

  // Vistas previas aún sin aceptar; `hash` lo calcula el servidor.
  async savePreview(hash: string, buffer: Buffer) {
    const dir = join(this.dir, 'previews');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${hash}.pdf`), buffer);
  }

  async readPreview(hash: string): Promise<Buffer> {
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new Error('invalid preview id');
    return readFile(join(this.dir, 'previews', `${hash}.pdf`));
  }

  async delete(relativePath: string): Promise<void> {
    await unlink(join(this.dir, relativePath));
  }
}
