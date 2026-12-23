import { Controller, Get, Param, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { OfferResearchService } from './offer-research.service.js';

// DEC-106 / RULE-008: la investigación de una oferta se lanza a petición y la
// procesa el worker; la web y el chat solo leen el resultado por GET.
@ApiTags('opportunities')
@Controller('opportunities')
export class OfferResearchController {
  constructor(private readonly research: OfferResearchService) {}

  @Post(':id/research')
  async enqueue(@Param('id') id: string, @Req() req: Request) {
    return this.research.enqueue(id, req.client ?? 'web');
  }

  @Get(':id/research')
  async latest(@Param('id') id: string) {
    return this.research.latestFor(id);
  }
}
