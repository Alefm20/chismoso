import { Module } from '@nestjs/common';
import { FactsController } from './facts.controller.js';
import { PersonalController } from './personal.controller.js';
import { PreferencesController } from './preferences.controller.js';
import { ProfileService } from './profile.service.js';
import { ResumeController } from './resume.controller.js';
import { ResumeBriefController } from './resume-brief.controller.js';
import { ResumeDraftController } from './resume-draft.controller.js';
import { ResumeStorageService } from './resume-storage.service.js';
import { ChromePdfRenderer } from './resume-generation/chrome-pdf.renderer.js';
import { ResumeGenerationService } from './resume-generation/resume-generation.service.js';
import { SkillsController } from './skills.controller.js';
import { TechnologiesController } from './technologies.controller.js';

@Module({
  controllers: [
    ResumeController,
    ResumeDraftController,
    ResumeBriefController,
    FactsController,
    PreferencesController,
    PersonalController,
    TechnologiesController,
    SkillsController,
  ],
  providers: [ProfileService, ResumeStorageService, ResumeGenerationService, ChromePdfRenderer],
  // El asistente ejecuta acciones de la persona (propuestas confirmadas) con él.
  exports: [ProfileService, ResumeGenerationService, ResumeStorageService],
})
export class ProfileModule {}
