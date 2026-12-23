import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../core/prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { dueReminders, type ReminderKind } from './interview-reminders.js';

const H = 3_600_000;

// Solo en el proceso worker (como SendQueueWorkerService): cada minuto emite los
// recordatorios internos de entrevistas a 24 h y 1 h (B5-S2, AC5). Son avisos
// internos: no envían nada, así que no dependen de la parada de emergencia.
@Injectable()
export class InterviewRemindersWorkerService {
  private readonly logger = new Logger(InterviewRemindersWorkerService.name);
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const n = await this.processDue(new Date());
      if (n > 0) this.logger.log(`interview reminders: ${n}`);
    } catch (err) {
      this.logger.error(`interview reminders worker: ${(err as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  // `now` inyectable para probarlo.
  async processDue(now: Date): Promise<number> {
    const rows = await this.prisma.interview.findMany({
      where: { status: 'SCHEDULED', startsAt: { gt: now, lte: new Date(now.getTime() + 24 * H) } },
      include: {
        application: {
          include: {
            jobOpportunity: { select: { title: true, company: { select: { name: true } } } },
            companyTarget: { select: { company: { select: { name: true } } } },
          },
        },
      },
    });
    let sent = 0;
    for (const row of rows) {
      for (const kind of dueReminders(row, now)) {
        if (await this.remind(row, kind)) sent++;
      }
    }
    return sent;
  }

  private async remind(
    row: {
      id: string;
      startsAt: Date;
      timeZone: string;
      application: {
        jobOpportunity: { title: string; company: { name: string } } | null;
        companyTarget: { company: { name: string } } | null;
      };
    },
    kind: ReminderKind,
  ): Promise<boolean> {
    // Reclamo atómico: solo un proceso envía cada recordatorio, y no si la hora cambió entretanto.
    const field = kind === '24h' ? 'reminder24hSentAt' : 'reminder1hSentAt';
    const { count } = await this.prisma.interview.updateMany({
      where: { id: row.id, status: 'SCHEDULED', startsAt: row.startsAt, [field]: null },
      data: { [field]: new Date() },
    });
    if (count !== 1) return false;
    const company = row.application.jobOpportunity?.company.name ?? row.application.companyTarget?.company.name ?? 'la empresa';
    const job = row.application.jobOpportunity?.title;
    const when = new Intl.DateTimeFormat('es-ES', { dateStyle: 'full', timeStyle: 'short', timeZone: row.timeZone }).format(row.startsAt);
    const dedupeKey = `interview:${row.id}:${kind}:${row.startsAt.getTime()}`;
    const note = await this.notifications.notify({
      kind: 'INTERVIEW',
      severity: kind === '1h' ? 'WARNING' : 'INFO',
      title: `Entrevista ${kind === '1h' ? 'en 1 hora' : 'mañana'}: ${company}${job ? ` · ${job}` : ''}`,
      body: `${when} (${row.timeZone})`,
      link: `/interviews/${row.id}`,
      entityType: 'Interview',
      entityId: row.id,
      dedupeKey,
    });
    // notify es best-effort (null si falla o si la clave ya existía). Si no hay aviso, se libera
    // la reclamación para reintentar en el siguiente tick.
    if (!note && !(await this.prisma.notification.findUnique({ where: { dedupeKey }, select: { id: true } }))) {
      await this.prisma.interview.updateMany({ where: { id: row.id, startsAt: row.startsAt }, data: { [field]: null } });
      return false;
    }
    return true;
  }
}
