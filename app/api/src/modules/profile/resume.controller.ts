import {
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import type { Request } from 'express';
import { ZodValidationPipe } from '../../core/common/zod-validation.pipe.js';
import { ProfileService } from './profile.service.js';
import { resumeTextQuerySchema, type ResumeTextQuery } from './profile.schemas.js';

const FORMAT_BY_MIME: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
};

const MIME_BY_FORMAT: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

@ApiTags('profile')
@Controller('profile/resume')
export class ResumeController {
  constructor(private readonly profile: ProfileService) {}

  @Post()
  @UseInterceptors(FileInterceptor('file'))
  async upload(
    @UploadedFile() file: Express.Multer.File,
    @Req() req: Request,
  ) {
    if (!file) throw new NotFoundException('file is required');
    const format = FORMAT_BY_MIME[file.mimetype] ?? 'bin';
    return this.profile.uploadResume(file.buffer, format, req.client ?? 'web');
  }

  @Get()
  async list() {
    return this.profile.listResumes();
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    return this.profile.getResume(id);
  }

  // Texto del CV (para que el asistente lo lea), con tope de caracteres.
  @Get(':id/text')
  async text(
    @Param('id') id: string,
    @Query(new ZodValidationPipe(resumeTextQuerySchema)) query: ResumeTextQuery,
  ) {
    return this.profile.getResumeText(id, query.maxChars);
  }

  @Get(':id/file')
  async getFile(
    @Param('id') id: string,
    @Query('disposition') disposition: string | undefined,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    // El archivo puede llevar la foto y todos los datos: solo la persona. El
    // asistente lee el texto con /text.
    if (req.client === 'plugin') throw new ForbiddenException('downloading a resume is reserved to the person');
    const { doc, buffer } = await this.profile.getResumeFile(id);
    const type = disposition === 'inline' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', MIME_BY_FORMAT[doc.format] ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `${type}; filename="resume-v${doc.version}.${doc.format}"`);
    res.send(buffer);
  }

  @Delete(':id')
  async remove(@Param('id') id: string, @Req() req: Request) {
    await this.profile.deleteResume(id, req.client ?? 'web');
    return { ok: true };
  }
}
