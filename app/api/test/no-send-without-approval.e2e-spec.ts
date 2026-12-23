import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { vi } from 'vitest';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/core/prisma/prisma.service.js';
import { AuditService } from '../src/core/audit/audit.service.js';
import { NotificationsService } from '../src/modules/notifications/notifications.service.js';
import { SystemSettingsService } from '../src/core/system-settings/system-settings.service.js';
import { SearchDefinitionsService } from '../src/modules/search-definitions/search-definitions.service.js';
import { AgentRunsService } from '../src/modules/agent-runs/agent-runs.service.js';
import { MAIL_SENDER, type MailSender } from '../src/modules/communications/mail-sender.js';
import { SearchSchedulerService } from '../src/modules/sources/search-scheduler.service.js';
import { CompanyEnrichmentService } from '../src/modules/company-enrichment/company-enrichment.service.js';
import type { WebScraper } from '../src/modules/sources/connectors/companies/web-scraper.js';
import { SendQueueService } from '../src/modules/communications/send-queue.service.js';
import { PROPOSAL_TTL_MS, proposalHash } from '../src/modules/assistant/proposals/proposals.service.js';
import { APPROVAL_TTL_HOURS } from '../src/modules/approvals/approvals.schemas.js';

// B1-S5 · AC13 (REQ-024) y AC10 (REQ-057/DEC-091): ningún camino envía sin una
// aprobación válida, y toda aprobación dura 24 h y se usa una sola vez.
//
// Caminos que pueden terminar en un correo (comprobado con grep en src/ de
// `mailSender.send`, `MAIL_SENDER` y `messages.send`: el ÚNICO sitio que llama
// al MailSender es SendExecutor.run, y el único que llama a Gmail es
// GmailMailSender, que solo se alcanza por el provider MAIL_SENDER):
//   1. Web: POST /communications/send/:draftId        -> CommunicationsService.send -> SendExecutor
//   2. Plugin/MCP: POST /approvals/verify (consume)    -> SendGuard (el MCP envía con su cuenta; el backend no llama al MailSender)
//   3. Cola: SendQueueService.processDue (worker)      -> SendExecutor
//   4. Agente autónomo (worker de agent-runs)          -> sin herramienta de envío: solo sugiere
//   5. Propuestas del agente (ActionProposal)          -> sin acción de envío registrada
//   6. Parada de emergencia activa                     -> SendGuard bloquea en 1, 2 y 3
describe('Ningún camino envía sin aprobación (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let queue: SendQueueService;
  let agent: AgentRunsService;
  let makeAgent: (text?: string) => AgentRunsService;
  // Espía sobre el provider MAIL_SENDER: la aserción central de AC13.
  const sendSpy = vi.fn(async (..._args: unknown[]) => ({ providerMessageId: 'spy-1' }));
  const sender: MailSender = { send: sendSpy as never };
  const webKey = () => process.env.WEB_CLIENT_KEY as string;
  const pluginKey = () => process.env.PLUGIN_CLIENT_KEY as string;
  const http = () => request(app.getHttpServer());
  const HOUR = 60 * 60 * 1000;
  const NOBODY = '00000000-0000-4000-8000-000000000000';

  let opportunityId: string;
  let companyId: string;
  let seq = 0;

  async function cleanup() {
    await prisma.companyEnrichment.deleteMany();
    await prisma.searchDefinition.deleteMany({ where: { name: 'E2E programada' } });
    await prisma.companyTarget.deleteMany();
    await prisma.queuedSend.deleteMany();
    await prisma.communicationEvent.deleteMany();
    await prisma.outreachApproval.deleteMany();
    await prisma.outreachDraft.deleteMany();
    await prisma.doNotContact.deleteMany();
    await prisma.contactChannel.deleteMany();
    await prisma.jobOpportunity.deleteMany();
    await prisma.company.deleteMany();
    await prisma.jobSource.deleteMany();
    await prisma.notification.deleteMany();
    await prisma.actionProposal.deleteMany();
    await prisma.professionalFact.deleteMany();
    await prisma.agentRunStep.deleteMany();
    await prisma.agentRun.deleteMany();
    await prisma.agentGoal.deleteMany();
    await prisma.backgroundTask.deleteMany({ where: { type: 'agent_run' } });
    await prisma.systemSettings.deleteMany();
  }

  beforeAll(async () => {
    process.env.DATABASE_URL = process.env.DATABASE_URL_TEST;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(MAIL_SENDER)
      .useValue(sender)
      .compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
    queue = app.get(SendQueueService);
    await cleanup();

    const company = await http().post('/companies').set('x-client-key', webKey()).send({ name: 'Guard Co', domain: 'guard-co.example' }).expect(201);
    companyId = company.body.id;
    const source = await http().post('/sources').set('x-client-key', webKey()).send({ name: 'Guard Source', path: 'PORTAL', access: 'API' }).expect(201);
    const opportunity = await http()
      .post('/opportunities')
      .set('x-client-key', webKey())
      .send({ sourceId: source.body.id, company: { name: 'Guard Co', domain: 'guard-co.example' }, title: 'Backend Engineer', originalUrl: 'https://guard-co.example/jobs/1' })
      .expect(201);
    opportunityId = opportunity.body.id;
    // El worker autónomo, con un Claude simulado que SUGIERE enviar (lo peor que puede decir).
    const claude = {
      enabled: true,
      run: vi.fn(async () => ({
        text: '```json\n{"summary":"listo","progressDelta":1,"suggestions":[{"type":"draft_outreach","title":"Enviar el correo ya","reason":"es urgente","refs":{}},{"type":"apply","title":"Aplicar ahora","reason":"","refs":{}}]}\n```',
        usage: { inputTokens: 10, outputTokens: 10 },
      })),
    };
    makeAgent = (text?: string) => new AgentRunsService(
      prisma,
      app.get(AuditService, { strict: false }),
      app.get(NotificationsService, { strict: false }),
      app.get(SystemSettingsService, { strict: false }),
      app.get(SearchDefinitionsService, { strict: false }),
      (text ? { enabled: true, run: vi.fn(async () => ({ text, usage: { inputTokens: 1, outputTokens: 1 } })) } : claude) as never,
    );
    agent = makeAgent();
  });

  afterAll(async () => {
    await cleanup();
    await app.close();
  });

  beforeEach(async () => {
    sendSpy.mockClear();
    await prisma.companyEnrichment.deleteMany();
    await prisma.searchDefinition.deleteMany({ where: { name: 'E2E programada' } });
    await prisma.companyTarget.deleteMany();
    await prisma.queuedSend.deleteMany();
    await prisma.communicationEvent.deleteMany();
    await prisma.outreachApproval.deleteMany();
    await prisma.outreachDraft.deleteMany();
    await prisma.notification.deleteMany();
    await prisma.actionProposal.deleteMany();
    await prisma.professionalFact.deleteMany();
    await prisma.agentRunStep.deleteMany();
    await prisma.agentRun.deleteMany();
    await prisma.agentGoal.deleteMany();
    await prisma.backgroundTask.deleteMany({ where: { type: 'agent_run' } });
    await prisma.doNotContact.deleteMany();
    await prisma.systemSettings.deleteMany();
  });

  async function draftOnly(email: string) {
    seq += 1;
    const channel = await http().post(`/companies/${companyId}/contacts`).set('x-client-key', webKey()).send({ type: 'EMAIL', value: email }).expect(201);
    const draft = await http()
      .post('/drafts')
      .set('x-client-key', webKey())
      .send({ targetType: 'JOB_OPPORTUNITY', jobOpportunityId: opportunityId, recipientChannelId: channel.body.id, subject: `Asunto ${seq}`, body: `Hola, mensaje ${seq}.` })
      .expect(201);
    return { draftId: draft.body.id as string, subject: draft.body.subject as string, body: draft.body.body as string, email };
  }

  async function approvedDraft(email: string) {
    const d = await draftOnly(email);
    const approval = await http().post('/approvals').set('x-client-key', webKey()).send({ draftId: d.draftId, channel: 'DASHBOARD' }).expect(201);
    return { ...d, approvalId: approval.body.id as string };
  }

  const sendReq = (draftId: string, key = webKey()) => http().post(`/communications/send/${draftId}`).set('x-client-key', key);
  const verify = (d: { email: string; subject: string; body: string }, consume = true) =>
    http().post('/approvals/verify').set('x-client-key', pluginKey()).send({ to: d.email, subject: d.subject, body: d.body, consume });
  const killSwitch = (enabled: boolean) => http().post('/system-settings/kill-switch').set('x-client-key', webKey()).send({ enabled }).expect(201);
  const approval = (id: string) => prisma.outreachApproval.findUniqueOrThrow({ where: { id } });
  const noMail = () => expect(sendSpy).not.toHaveBeenCalled();
  const noSentEvents = async () =>
    expect(await prisma.communicationEvent.count({ where: { type: 'SENT' } })).toBe(0);

  describe('AC13 · sin aprobación válida, ningún camino envía', () => {
    it('1 · web send(): sin aprobación, 403 y cero llamadas al MailSender', async () => {
      const d = await draftOnly('a@web.example');
      const res = await sendReq(d.draftId).expect(403);
      expect(res.body).toMatchObject({ reason: 'no_valid_approval' });
      // el plugin (agente) tampoco puede por esta vía sin aprobación
      await sendReq(d.draftId, pluginKey()).expect(403);
      noMail();
      await noSentEvents();
    });

    it('1 · web send(): aprobación caducada, usada o con el borrador cambiado -> 403', async () => {
      const expired = await approvedDraft('b@web.example');
      await prisma.outreachApproval.update({ where: { id: expired.approvalId }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await sendReq(expired.draftId).expect(403)).body.reason).toBe('no_valid_approval');

      const used = await approvedDraft('c@web.example');
      await prisma.outreachApproval.update({ where: { id: used.approvalId }, data: { usedAt: new Date() } });
      await sendReq(used.draftId).expect(403);

      const changed = await approvedDraft('d@web.example');
      await prisma.outreachDraft.update({ where: { id: changed.draftId }, data: { body: `${changed.body}\nPD: cambio tras aprobar` } });
      expect((await sendReq(changed.draftId).expect(403)).body.reason).toBe('content_changed');
      noMail();
    });

    it('2 · plugin/MCP verify con consume: sin aprobación, caducada o usada, allowed=false', async () => {
      const none = await draftOnly('a@mcp.example');
      expect((await verify(none).expect(200)).body).toMatchObject({ allowed: false, reason: 'no_valid_approval' });

      const expired = await approvedDraft('b@mcp.example');
      await prisma.outreachApproval.update({ where: { id: expired.approvalId }, data: { expiresAt: new Date(Date.now() - 1000) } });
      expect((await verify(expired).expect(200)).body).toMatchObject({ allowed: false, reason: 'approval_expired' });

      const used = await approvedDraft('c@mcp.example');
      await prisma.outreachApproval.update({ where: { id: used.approvalId }, data: { usedAt: new Date() } });
      expect((await verify(used).expect(200)).body).toMatchObject({ allowed: false, reason: 'already_used' });
      noMail(); // el MCP envía con su propia cuenta; el backend nunca llama al MailSender aquí
    });

    it('3 · worker de la cola con fila manipulada: sin aprobación, ajena, «ya gastada» falsa o pasado el tope -> cancela y no envía', async () => {
      const past = new Date(Date.now() - 60_000);
      // (a) aprobación inexistente
      const a = await draftOnly('a@queue.example');
      await prisma.queuedSend.create({ data: { draftId: a.draftId, approvalId: NOBODY, notBefore: past, reason: 'rate_limited_daily' } });
      // (b) aprobación de OTRO borrador
      const other = await approvedDraft('other@queue.example');
      const b = await draftOnly('b@queue.example');
      await prisma.queuedSend.create({ data: { draftId: b.draftId, approvalId: other.approvalId, notBefore: past, reason: 'rate_limited_daily' } });
      // (c) approvalConsumed=true sobre una aprobación que nunca se gastó
      const c = await approvedDraft('c@queue.example');
      await prisma.queuedSend.create({ data: { draftId: c.draftId, approvalId: c.approvalId, notBefore: past, reason: 'provider_error', approvalConsumed: true } });
      // (d) aprobación caducada pasado el tope de la cola (queuedAt de hace 5 días)
      const d = await approvedDraft('d@queue.example');
      await prisma.outreachApproval.update({ where: { id: d.approvalId }, data: { expiresAt: new Date(Date.now() - 4 * 24 * HOUR) } });
      await prisma.queuedSend.create({ data: { draftId: d.draftId, approvalId: d.approvalId, notBefore: past, reason: 'rate_limited_daily', queuedAt: new Date(Date.now() - 5 * 24 * HOUR) } });

      expect(await queue.processDue(new Date())).toMatchObject({ sent: 0, cancelled: 4 });
      expect(await prisma.queuedSend.count({ where: { status: 'CANCELLED' } })).toBe(4);
      expect((await approval(c.approvalId)).usedAt).toBeNull();
      expect((await approval(other.approvalId)).usedAt).toBeNull();
      noMail();
      await noSentEvents();
    });

    it('4 · agente autónomo: el tick solo deja sugerencias PENDING y notificadas; no hay envío, cola ni aprobación gastada', async () => {
      await prisma.agentGoal.create({ data: { kind: 'JOBS', title: 'Backend', status: 'ACTIVE' } });
      const draft = await approvedDraft('agent@agent.example');
      expect(await agent.tick(new Date())).toMatchObject({ started: 1 });
      const run = await prisma.agentRun.findFirstOrThrow({ include: { steps: true } });
      const claudeStep = run.steps.find((s) => s.kind === 'claude');
      const suggestions = (claudeStep?.output as { suggestions: { status: string }[] }).suggestions;
      expect(suggestions.map((s) => s.status)).toEqual(['PENDING', 'PENDING']);
      expect(await prisma.notification.count({ where: { kind: 'APPROVAL_PENDING', entityId: run.id } })).toBe(1);
      expect(await prisma.queuedSend.count()).toBe(0);
      expect((await approval(draft.approvalId)).usedAt).toBeNull();
      noMail();
      await noSentEvents();
    });

    it('4 · el agente (clave plugin) no puede aprobar ni enviar sin aprobación', async () => {
      const d = await draftOnly('noapprove@agent.example');
      await http().post('/approvals').set('x-client-key', pluginKey()).send({ draftId: d.draftId, channel: 'CLI' }).expect(400);
      expect(await prisma.outreachApproval.count()).toBe(0);
      await sendReq(d.draftId, pluginKey()).expect(403);
      noMail();
    });

    it('5 · propuestas del agente: no existe acción de envío; una fila manipulada tampoco ejecuta nada', async () => {
      for (const tool of ['send_outreach', 'send_email', 'send']) {
        await http().post('/assistant/proposals').set('x-client-key', pluginKey()).send({ tool, params: { draftId: NOBODY } }).expect(400);
      }
      const d = await approvedDraft('prop@agent.example');
      const params = { draftId: d.draftId };
      const row = await prisma.actionProposal.create({
        data: { tool: 'send_outreach', params, summary: 'Enviar', risk: 'write', hash: proposalHash('send_outreach', params), expiresAt: new Date(Date.now() + HOUR) },
      });
      await http().post(`/assistant/proposals/${row.id}/confirm`).set('x-client-key', pluginKey()).expect(403);
      await http().post(`/assistant/proposals/${row.id}/confirm`).set('x-client-key', webKey()).expect(409);
      expect((await prisma.actionProposal.findUniqueOrThrow({ where: { id: row.id } })).status).toBe('FAILED');
      expect((await approval(d.approvalId)).usedAt).toBeNull();
      noMail();
      await noSentEvents();
    });

    it('6 · parada de emergencia: web, MCP, cola y agente bloqueados con motivo kill_switch, sin gastar la aprobación', async () => {
      const web = await approvedDraft('web@kill.example');
      const mcp = await approvedDraft('mcp@kill.example');
      const queued = await approvedDraft('queued@kill.example');
      await prisma.queuedSend.create({ data: { draftId: queued.draftId, approvalId: queued.approvalId, notBefore: new Date(Date.now() - 60_000), reason: 'rate_limited_daily' } });
      await prisma.agentGoal.create({ data: { kind: 'JOBS', title: 'Con parada', status: 'ACTIVE' } });
      await killSwitch(true);

      const res = await sendReq(web.draftId).expect(403);
      expect(res.body).toMatchObject({ reason: 'kill_switch' });
      expect((await verify(mcp).expect(200)).body).toMatchObject({ allowed: false, reason: 'kill_switch' });
      expect((await verify(mcp, false).expect(200)).body).toMatchObject({ allowed: false, reason: 'kill_switch' });
      expect(await queue.processDue(new Date())).toMatchObject({ sent: 0, cancelled: 0, requeued: 0, skipped: 0 });
      expect(await agent.tick(new Date())).toMatchObject({ started: 0, reason: 'kill_switch' });

      noMail();
      for (const id of [web.approvalId, mcp.approvalId, queued.approvalId]) expect((await approval(id)).usedAt).toBeNull();
      expect(await prisma.queuedSend.findUniqueOrThrow({ where: { draftId: queued.draftId } })).toMatchObject({ status: 'QUEUED', cancelReason: null });

      // Al levantarla, la misma aprobación vale (no se consumió) y sale exactamente una vez.
      await killSwitch(false);
      await sendReq(web.draftId).expect(201);
      expect(sendSpy).toHaveBeenCalledTimes(1);
    });

    it('control positivo: con aprobación válida y sin parada, send() sí llama una vez al MailSender', async () => {
      const ok = await approvedDraft('ok@control.example');
      await sendReq(ok.draftId).expect(201);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      await sendReq(ok.draftId).expect((r) => expect([403, 409]).toContain(r.status));
      expect(sendSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('AC11 · lo sugerido por el agente es una ActionProposal que solo la persona ejecuta', () => {
    async function runAgentSuggesting(suggestions: unknown[]) {
      const text = `\`\`\`json\n${JSON.stringify({ summary: 'ok', progressDelta: 0, suggestions })}\n\`\`\``;
      await prisma.agentGoal.create({ data: { kind: 'EMPLOYER', title: 'Empleadores', status: 'ACTIVE' } });
      await makeAgent(text).tick(new Date());
      return prisma.agentRun.findFirstOrThrow({ include: { steps: true } });
    }
    const pending = () => http().get('/assistant/proposals?status=PENDING').set('x-client-key', webKey()).expect(200);

    it('el tick crea la propuesta PENDING (24 h, hash, origen del run), con aviso, listada junto a las del chat; el run sigue mostrando la sugerencia con su enlace', async () => {
      const run = await runAgentSuggesting([
        { type: 'create_company_target', title: 'Guardar Guard Co', reason: 'encaja', refs: { companyId } },
        { type: 'draft_outreach', title: 'Escribirles', reason: '', refs: { companyId } },
      ]);
      const list = await pending();
      expect(list.body).toHaveLength(1);
      expect(list.body[0]).toMatchObject({ tool: 'create_company_target', status: 'PENDING', sessionId: `agent-run:${run.id}` });
      expect(list.body[0]).not.toHaveProperty('hash');
      const row = await prisma.actionProposal.findUniqueOrThrow({ where: { id: list.body[0].id } });
      expect(Math.abs(row.expiresAt.getTime() - row.createdAt.getTime() - 24 * HOUR)).toBeLessThan(2000);
      expect(row.hash).toBe(proposalHash('create_company_target', row.params));
      // Una sola notificación, la agregada del run (con el número de propuestas); ninguna por propuesta.
      expect(await prisma.notification.count({ where: { kind: 'APPROVAL_PENDING' } })).toBe(1);
      const note = await prisma.notification.findFirstOrThrow({ where: { kind: 'APPROVAL_PENDING' } });
      expect(note).toMatchObject({ entityType: 'AgentRun', entityId: run.id });
      expect(note.body).toMatch(/1 propuesta/);
      const out = (run.steps.find((s) => s.kind === 'claude')?.output as { suggestions: { proposalId?: string }[] }).suggestions;
      expect(out[0].proposalId).toBe(row.id);
      expect(out[1].proposalId).toBeUndefined();
      // Nada se ejecutó todavía: ni objetivo ni correo.
      expect(await prisma.companyTarget.count()).toBe(0);
      noMail();
    });

    it('la misma sugerencia en otra ejecución no duplica la propuesta pendiente', async () => {
      await runAgentSuggesting([{ type: 'enrich_company', title: 'Investigar', reason: '', refs: { companyId } }]);
      await prisma.agentRunStep.deleteMany();
      await prisma.agentRun.deleteMany();
      await prisma.agentGoal.deleteMany();
      await prisma.backgroundTask.deleteMany({ where: { type: 'agent_run' } });
      await runAgentSuggesting([{ type: 'enrich_company', title: 'Investigar', reason: '', refs: { companyId } }]);
      expect(await prisma.actionProposal.count({ where: { tool: 'enrich_company', status: 'PENDING' } })).toBe(1);
    });

    it('confirmarla (solo la persona) ejecuta por el servicio normal; el agente no puede', async () => {
      await runAgentSuggesting([{ type: 'create_company_target', title: 'Guardar', reason: '', refs: { companyId } }]);
      const id = (await pending()).body[0].id as string;
      await http().post(`/assistant/proposals/${id}/confirm`).set('x-client-key', pluginKey()).expect(403);
      expect(await prisma.companyTarget.count()).toBe(0);
      await http().post(`/assistant/proposals/${id}/confirm`).set('x-client-key', webKey()).expect(200);
      expect(await prisma.companyTarget.count({ where: { companyId } })).toBe(1);
      await http().post(`/assistant/proposals/${id}/confirm`).set('x-client-key', webKey()).expect(409);
      expect(await prisma.companyTarget.count({ where: { companyId } })).toBe(1);
    });
  });

  describe('AC11 · sugerencia y propuesta son la misma decisión (ambos sentidos)', () => {
    const suggest = async () => {
      const text = `\`\`\`json\n${JSON.stringify({ summary: 'ok', progressDelta: 0, suggestions: [{ type: 'create_company_target', title: 'Guardar', reason: '', refs: { companyId } }] })}\n\`\`\``;
      await prisma.agentGoal.create({ data: { kind: 'EMPLOYER', title: 'Empleadores', status: 'ACTIVE' } });
      await makeAgent(text).tick(new Date());
      const run = await prisma.agentRun.findFirstOrThrow();
      const proposal = await prisma.actionProposal.findFirstOrThrow({ where: { sessionId: `agent-run:${run.id}` } });
      return { runId: run.id, proposalId: proposal.id };
    };
    const decide = (runId: string, status: 'ACCEPTED' | 'DISMISSED', key = webKey()) =>
      http().post(`/agent-runs/${runId}/suggestions/0`).set('x-client-key', key).send({ status });
    const suggestionStatus = async (runId: string) => {
      const run = await http().get(`/agent-runs/${runId}`).set('x-client-key', webKey()).expect(200);
      return run.body.steps.find((s: { kind: string }) => s.kind === 'claude').output.suggestions[0].status as string;
    };

    it('aceptar la sugerencia del run confirma la propuesta (se ejecuta una vez) y el run lo refleja', async () => {
      const { runId, proposalId } = await suggest();
      expect(await suggestionStatus(runId)).toBe('PENDING');
      await decide(runId, 'ACCEPTED', pluginKey()).expect(403);
      await decide(runId, 'ACCEPTED').expect(201);
      expect((await prisma.actionProposal.findUniqueOrThrow({ where: { id: proposalId } })).status).toBe('CONFIRMED');
      expect(await prisma.companyTarget.count({ where: { companyId } })).toBe(1);
      expect(await suggestionStatus(runId)).toBe('ACCEPTED');
      await decide(runId, 'ACCEPTED').expect(400); // ya decidida
      expect(await prisma.companyTarget.count({ where: { companyId } })).toBe(1);
    });

    it('descartar la sugerencia rechaza la propuesta; no se ejecuta', async () => {
      const { runId, proposalId } = await suggest();
      await decide(runId, 'DISMISSED').expect(201);
      expect((await prisma.actionProposal.findUniqueOrThrow({ where: { id: proposalId } })).status).toBe('REJECTED');
      expect(await suggestionStatus(runId)).toBe('DISMISSED');
      expect(await prisma.companyTarget.count()).toBe(0);
    });

    it('confirmar desde Aprobaciones pendientes se refleja en el run; rechazar también', async () => {
      const a = await suggest();
      await http().post(`/assistant/proposals/${a.proposalId}/confirm`).set('x-client-key', webKey()).expect(200);
      expect(await suggestionStatus(a.runId)).toBe('ACCEPTED');
      await prisma.agentRunStep.deleteMany();
      await prisma.agentRun.deleteMany();
      await prisma.agentGoal.deleteMany();
      await prisma.backgroundTask.deleteMany({ where: { type: 'agent_run' } });
      await prisma.companyTarget.deleteMany();
      const b = await suggest();
      await http().post(`/assistant/proposals/${b.proposalId}/reject`).set('x-client-key', webKey()).expect(200);
      expect(await suggestionStatus(b.runId)).toBe('DISMISSED');
    });

    it('caducada o con parada activa: aceptar desde el run falla igual que confirmar la propuesta', async () => {
      const { runId, proposalId } = await suggest();
      await killSwitch(true);
      await decide(runId, 'ACCEPTED').expect(403);
      expect((await prisma.actionProposal.findUniqueOrThrow({ where: { id: proposalId } })).status).toBe('PENDING');
      expect(await suggestionStatus(runId)).toBe('PENDING');
      await killSwitch(false);
      await prisma.actionProposal.update({ where: { id: proposalId }, data: { expiresAt: new Date(Date.now() - 1) } });
      await decide(runId, 'ACCEPTED').expect(409);
      expect(await suggestionStatus(runId)).toBe('EXPIRED');
      expect(await prisma.companyTarget.count()).toBe(0);
    });

    it('una búsqueda lanzada al confirmar una propuesta del agente queda como AGENT (cuenta para searchesPerDay)', async () => {
      const params = { categories: ['bares'], zone: 'Madrid', relationship: 'CLIENT', limit: 5 };
      const row = await prisma.actionProposal.create({
        data: { tool: 'run_osm_search', params, summary: 'Buscar', risk: 'write', sessionId: `agent-run:${NOBODY}`, hash: proposalHash('run_osm_search', { ...params }), expiresAt: new Date(Date.now() + HOUR) },
      });
      await http().post(`/assistant/proposals/${row.id}/confirm`).set('x-client-key', webKey()).expect(200);
      const runs = await prisma.discoveryRun.findMany({ where: { searchDefinition: { name: { startsWith: 'Empresas:' } } }, include: { searchDefinition: true } });
      expect(runs).toHaveLength(1);
      expect(runs[0].trigger).toBe('AGENT');
      expect(runs[0].searchDefinition.triggers).toEqual(['AGENT']);
      await prisma.discoveryRun.deleteMany({ where: { id: runs[0].id } });
      await prisma.searchDefinitionSource.deleteMany({ where: { searchDefinitionId: runs[0].searchDefinitionId } });
      await prisma.searchDefinition.deleteMany({ where: { id: runs[0].searchDefinitionId } });
    });

    it('las acciones internas de la persona se confirman con la parada activa; las que tienen efectos no', async () => {
      const fact = await http().post('/profile/facts').set('x-client-key', pluginKey()).send({ kind: 'TECHNOLOGY', content: 'Interna', origin: 'INFERRED_AGENT' }).expect(201);
      const p = await http().post('/assistant/proposals').set('x-client-key', pluginKey()).send({ tool: 'delete_fact', params: { factId: fact.body.id } }).expect(201);
      await killSwitch(true);
      await http().post(`/assistant/proposals/${p.body.id}/confirm`).set('x-client-key', webKey()).expect(200);
      expect(await prisma.professionalFact.count({ where: { id: fact.body.id } })).toBe(0);
      await killSwitch(false);
    });
  });

  describe('AC14 · con la parada activa no avanza ningún worker ni herramienta; al levantarla, reanudan', () => {
    const scrape = vi.fn<WebScraper['scrape']>(async () => ({ pagesVisited: ['https://guard-co.example/'], blockedByRobots: [], errors: [], technologies: [], emails: [], phones: [], careers: [], atsBoards: [] }));

    it('scheduler: no lee ni reclama (nextRunAt intacto) y no lanza; al levantarla lanza y avanza', async () => {
      const def = await prisma.searchDefinition.create({
        data: { name: 'E2E programada', path: 'PORTAL', triggers: ['SCHEDULED'], frequency: 'DAILY', nextRunAt: new Date(Date.now() - 60_000) },
      });
      const triggerRuns = vi.fn(async () => []);
      const scheduler = new SearchSchedulerService(prisma, { triggerRuns } as never, app.get(SystemSettingsService, { strict: false }));
      await killSwitch(true);
      await scheduler.runDue(new Date());
      expect(triggerRuns).not.toHaveBeenCalled();
      expect((await prisma.searchDefinition.findUniqueOrThrow({ where: { id: def.id } })).nextRunAt?.getTime()).toBe(def.nextRunAt!.getTime());
      expect(await prisma.auditEvent.count({ where: { action: 'worker.paused_kill_switch', actorId: 'search-scheduler' } })).toBeGreaterThan(0);
      await killSwitch(false);
      await scheduler.runDue(new Date());
      expect(triggerRuns).toHaveBeenCalledTimes(1);
      expect((await prisma.searchDefinition.findUniqueOrThrow({ where: { id: def.id } })).nextRunAt!.getTime()).toBeGreaterThan(Date.now());
    });

    it('enriquecimiento: el QUEUED sigue QUEUED (sin fallo ni intento) y no se scrapea; al levantarla se procesa', async () => {
      const enrichment = app.get(CompanyEnrichmentService, { strict: false });
      (enrichment as unknown as { scraper: WebScraper }).scraper = { scrape };
      scrape.mockClear();
      const queued = await http().post(`/companies/${companyId}/enrich`).set('x-client-key', webKey()).expect(201);
      await killSwitch(true);
      expect(await enrichment.processPending()).toBe(0);
      expect(await enrichment.process(queued.body.id)).toBe(false);
      expect(scrape).not.toHaveBeenCalled();
      expect(await prisma.companyEnrichment.findUniqueOrThrow({ where: { id: queued.body.id } })).toMatchObject({ status: 'QUEUED', error: null });
      await killSwitch(false);
      expect(await enrichment.processPending()).toBe(1);
      expect(scrape).toHaveBeenCalledTimes(1);
      expect((await prisma.companyEnrichment.findUniqueOrThrow({ where: { id: queued.body.id } })).status).toBe('COMPLETED');
    });

    it('herramientas del agente (plugin): enrich_company, create_company_target, run_osm_search, trigger_search y búsqueda web dan 403 kill_switch y no escriben; la persona (web) no se bloquea', async () => {
      await killSwitch(true);
      const plugin = (m: 'post', path: string, body: object = {}) => http()[m](path).set('x-client-key', pluginKey()).send(body);
      const defsBefore = await prisma.searchDefinition.count();
      const checks = [
        plugin('post', `/companies/${companyId}/enrich`),
        plugin('post', '/company-targets', { companyId }),
        plugin('post', '/company-searches', { categories: ['restaurantes'], zone: 'Madrid' }),
        plugin('post', `/search-definitions/${NOBODY}/runs`),
        plugin('post', '/agent-searches', { terms: ['x'] }),
      ];
      for (const r of await Promise.all(checks)) {
        expect(r.status).toBe(403);
        expect(r.body).toMatchObject({ reason: 'kill_switch' });
      }
      expect(await prisma.companyEnrichment.count()).toBe(0);
      expect(await prisma.companyTarget.count()).toBe(0);
      expect(await prisma.searchDefinition.count()).toBe(defsBefore);
      expect(await prisma.auditEvent.count({ where: { action: 'kill_switch.blocked' } })).toBeGreaterThanOrEqual(5);
      // La persona sigue pudiendo usar la web: la parada frena al agente y a los procesos, no a ella.
      await http().post('/company-targets').set('x-client-key', webKey()).send({ companyId }).expect(201);
      await prisma.companyTarget.deleteMany();
      // Al levantarla, las mismas herramientas funcionan.
      await killSwitch(false);
      await plugin('post', '/company-targets', { companyId }).expect(201);
      await plugin('post', `/companies/${companyId}/enrich`).expect(201);
      await plugin('post', `/search-definitions/${NOBODY}/runs`).expect(404);
    });

    it('confirmación de propuestas: con la parada, 403 y sigue PENDING sin ejecutar; al levantarla, ejecuta', async () => {
      const params = { companyId };
      const p = await http().post('/assistant/proposals').set('x-client-key', pluginKey()).send({ tool: 'create_company_target', params }).expect(201);
      await killSwitch(true);
      const res = await http().post(`/assistant/proposals/${p.body.id}/confirm`).set('x-client-key', webKey()).expect(403);
      expect(res.body).toMatchObject({ reason: 'kill_switch' });
      expect((await prisma.actionProposal.findUniqueOrThrow({ where: { id: p.body.id } })).status).toBe('PENDING');
      expect(await prisma.companyTarget.count()).toBe(0);
      await killSwitch(false);
      await http().post(`/assistant/proposals/${p.body.id}/confirm`).set('x-client-key', webKey()).expect(200);
      expect(await prisma.companyTarget.count({ where: { companyId } })).toBe(1);
    });
  });

  describe('AC10 · aprobaciones: 24 h y un solo uso, en las dos rutas', () => {
    it('OutreachApproval: caduca a las 24 h exactas desde que la persona aprueba', async () => {
      expect(APPROVAL_TTL_HOURS).toBe(24);
      const d = await approvedDraft('ttl@approval.example');
      const a = await approval(d.approvalId);
      expect(Math.abs(a.expiresAt.getTime() - a.createdAt.getTime() - 24 * HOUR)).toBeLessThan(2000);
    });

    it('OutreachApproval · confirmar dos veces: el primer envío sale, el segundo se rechaza y no hay segundo correo', async () => {
      const d = await approvedDraft('twice@approval.example');
      await sendReq(d.draftId).expect(201);
      expect(sendSpy).toHaveBeenCalledTimes(1);
      await sendReq(d.draftId).expect((r) => expect([403, 409]).toContain(r.status));
      expect(sendSpy).toHaveBeenCalledTimes(1);
      expect((await approval(d.approvalId)).usedAt).not.toBeNull();
    });

    it('OutreachApproval · verify con consume dos veces: la segunda ya no vale (already_used)', async () => {
      const d = await approvedDraft('twice@mcp-approval.example');
      expect((await verify(d).expect(200)).body).toMatchObject({ allowed: true, approvalId: d.approvalId });
      expect((await verify(d).expect(200)).body).toMatchObject({ allowed: false, reason: 'already_used' });
    });

    it('OutreachApproval · dos envíos simultáneos: solo uno sale', async () => {
      const d = await approvedDraft('race@approval.example');
      const results = await Promise.all([sendReq(d.draftId), sendReq(d.draftId)]);
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(sendSpy).toHaveBeenCalledTimes(1);
    });

    it('OutreachApproval · caducada (pasadas las 24 h): 403 y no se gasta', async () => {
      const d = await approvedDraft('late@approval.example');
      await prisma.outreachApproval.update({ where: { id: d.approvalId }, data: { expiresAt: new Date(Date.now() - 1) } });
      await sendReq(d.draftId).expect(403);
      expect((await approval(d.approvalId)).usedAt).toBeNull();
      noMail();
    });

    it('OutreachApproval · hash cambiado tras aprobar: 403 content_changed, sin gastar la aprobación', async () => {
      const d = await approvedDraft('hash@approval.example');
      await prisma.outreachApproval.update({ where: { id: d.approvalId }, data: { approvedHash: 'f'.repeat(64) } });
      expect((await sendReq(d.draftId).expect(403)).body.reason).toBe('content_changed');
      expect((await approval(d.approvalId)).usedAt).toBeNull();
      noMail();
    });

    async function newProposal() {
      seq += 1;
      const fact = await http().post('/profile/facts').set('x-client-key', pluginKey()).send({ kind: 'TECHNOLOGY', content: `Tec ${seq}`, origin: 'INFERRED_AGENT' }).expect(201);
      const p = await http().post('/assistant/proposals').set('x-client-key', pluginKey()).send({ tool: 'delete_fact', params: { factId: fact.body.id } }).expect(201);
      return { id: p.body.id as string, factId: fact.body.id as string };
    }
    const confirm = (id: string) => http().post(`/assistant/proposals/${id}/confirm`).set('x-client-key', webKey());

    it('ActionProposal: caduca a las 24 h exactas desde que se crea', async () => {
      expect(PROPOSAL_TTL_MS).toBe(24 * HOUR);
      const p = await newProposal();
      const row = await prisma.actionProposal.findUniqueOrThrow({ where: { id: p.id } });
      expect(Math.abs(row.expiresAt.getTime() - row.createdAt.getTime() - 24 * HOUR)).toBeLessThan(2000);
    });

    it('ActionProposal · confirmar dos veces: la segunda es 409 y la acción se ejecuta una vez', async () => {
      const p = await newProposal();
      await confirm(p.id).expect(200);
      await confirm(p.id).expect(409);
      expect(await prisma.auditEvent.count({ where: { action: 'fact.deleted', entityId: p.factId } })).toBe(1);
    });

    it('ActionProposal · caducada: 409, queda EXPIRED, no ejecuta y no se revive', async () => {
      const p = await newProposal();
      await prisma.actionProposal.update({ where: { id: p.id }, data: { expiresAt: new Date(Date.now() - 1) } });
      await confirm(p.id).expect(409);
      expect((await prisma.actionProposal.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('EXPIRED');
      expect(await prisma.professionalFact.count({ where: { id: p.factId } })).toBe(1);
      await confirm(p.id).expect(409);
    });

    it('ActionProposal · hash cambiado (parámetros alterados): 409, FAILED y no ejecuta', async () => {
      const p = await newProposal();
      const other = await newProposal();
      await prisma.actionProposal.update({ where: { id: p.id }, data: { params: { factId: other.factId } } });
      await confirm(p.id).expect(409);
      expect((await prisma.actionProposal.findUniqueOrThrow({ where: { id: p.id } })).status).toBe('FAILED');
      expect(await prisma.professionalFact.count({ where: { id: { in: [p.factId, other.factId] } } })).toBe(2);
    });
  });
});
