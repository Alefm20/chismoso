import { Inject, Injectable, Logger, Optional, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Client } from 'pg';
import { PrismaService } from '../../../core/prisma/prisma.service.js';

// Señales entre procesos (API ↔ worker) con LISTEN/NOTIFY de Postgres (RISK-024).
// La API y el worker son procesos distintos: lo que uno hace en memoria el otro
// no lo ve. NOTIFY llega en milisegundos; quien no escuche (caída, reconexión)
// sigue cubierto por el sondeo de la BD que ya existía.
export type PlanChannel = 'plan_cancel' | 'plan_event';
const CHANNELS: PlanChannel[] = ['plan_cancel', 'plan_event'];
const RETRY_MS = 2000;

export interface ListenClient {
  connect(): Promise<unknown>;
  query(sql: string): Promise<unknown>;
  on(event: 'notification', fn: (msg: { channel: string; payload?: string }) => void): unknown;
  on(event: 'error' | 'end', fn: (err?: Error) => void): unknown;
  end(): Promise<unknown>;
}
export const LISTEN_CLIENT_FACTORY = Symbol('LISTEN_CLIENT_FACTORY');
export type ListenClientFactory = () => ListenClient;

type Handler = (payload: string) => void;

@Injectable()
export class PlanSignals implements OnModuleDestroy {
  private readonly logger = new Logger(PlanSignals.name);
  private readonly handlers = new Map<PlanChannel, Set<Handler>>();
  private client: ListenClient | null = null;
  private connecting: Promise<void> | null = null;
  private retry: NodeJS.Timeout | null = null;
  private closed = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    @Optional() @Inject(LISTEN_CLIENT_FACTORY) private readonly factory?: ListenClientFactory,
  ) {}

  /** Publica en el canal. Nunca lanza: un fallo solo retrasa al sondeo. */
  async notify(channel: PlanChannel, payload: string) {
    try {
      await this.prisma.$executeRaw`SELECT pg_notify(${channel}, ${payload})`;
    } catch (err) {
      this.logger.warn(`pg_notify ${channel}: ${(err as Error).message}`);
    }
  }

  /** Escucha el canal; abre la conexión dedicada la primera vez. Devuelve la baja. */
  listen(channel: PlanChannel, handler: Handler): () => void {
    const set = this.handlers.get(channel) ?? new Set<Handler>();
    set.add(handler);
    this.handlers.set(channel, set);
    void this.ensure();
    return () => set.delete(handler);
  }

  /** Espera a que la escucha esté abierta (tests y arranque). */
  ready() {
    return this.connecting ?? Promise.resolve();
  }

  async onModuleDestroy() {
    this.closed = true;
    if (this.retry) clearTimeout(this.retry);
    const c = this.client;
    this.client = null;
    await c?.end().catch(() => undefined);
  }

  private ensure() {
    if (this.client || this.connecting || this.closed) return this.connecting ?? Promise.resolve();
    this.connecting = this.open().finally(() => {
      this.connecting = null;
    });
    return this.connecting;
  }

  private async open() {
    const client = this.factory ? this.factory() : (new Client({ connectionString: this.config.getOrThrow<string>('DATABASE_URL') }) as unknown as ListenClient);
    const drop = (err?: Error) => {
      if (this.client !== client) return;
      this.client = null;
      if (err) this.logger.warn(`escucha de señales caída: ${err.message}`);
      void client.end().catch(() => undefined);
      this.schedule();
    };
    client.on('error', drop);
    client.on('end', () => drop());
    client.on('notification', (msg) => {
      const set = this.handlers.get(msg.channel as PlanChannel);
      if (!set) return;
      for (const h of set) {
        try {
          h(msg.payload ?? '');
        } catch (err) {
          this.logger.warn(`señal ${msg.channel}: ${(err as Error).message}`);
        }
      }
    });
    try {
      await client.connect();
      for (const ch of CHANNELS) await client.query(`LISTEN ${ch}`);
      if (this.closed) {
        await client.end().catch(() => undefined);
        return;
      }
      this.client = client;
    } catch (err) {
      this.logger.warn(`no se pudo escuchar señales: ${(err as Error).message}`);
      await client.end().catch(() => undefined);
      this.schedule();
    }
  }

  private schedule() {
    if (this.closed || this.retry) return;
    this.retry = setTimeout(() => {
      this.retry = null;
      void this.ensure();
    }, RETRY_MS);
  }
}
