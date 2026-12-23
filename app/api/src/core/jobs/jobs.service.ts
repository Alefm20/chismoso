import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PgBoss } from 'pg-boss';

// Cola de tareas en Postgres (DEC-007). Solo la arranca el proceso worker.
@Injectable()
export class JobsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JobsService.name);
  readonly boss: PgBoss;

  constructor(config: ConfigService) {
    this.boss = new PgBoss(config.getOrThrow<string>('DATABASE_URL'));
    this.boss.on('error', (err) => this.logger.error(err));
  }

  async onModuleInit() {
    await this.boss.start();
    this.logger.log('pg-boss started');
  }

  async onModuleDestroy() {
    await this.boss.stop();
  }
}
