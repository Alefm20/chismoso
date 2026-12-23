-- Retira el dominio de empleo, correo y empresas. Primero se cierra lo que
-- quedaría a medias (sin borrar historial) y después se quitan las tablas.
-- Se conservan conversaciones, planes, auditoría, avisos y memoria.

-- Objetivos: los de empleo se detienen; los de clientes quedan en pausa (sus
-- búsquedas desaparecen) hasta que la persona los reanude.
UPDATE "AgentGoal" SET "status" = 'STOPPED', "stoppedAt" = (now() AT TIME ZONE 'UTC'), "updatedAt" = (now() AT TIME ZONE 'UTC')
WHERE "kind" IN ('JOBS', 'EMPLOYER') AND "status" IN ('ACTIVE', 'PAUSED');
UPDATE "AgentGoal" SET "status" = 'PAUSED', "updatedAt" = (now() AT TIME ZONE 'UTC')
WHERE "kind" = 'CLIENT' AND "status" = 'ACTIVE';

-- Ejecuciones, planes y tareas abiertas: sus pasos, subagentes y skills ya no existen.
UPDATE "AgentRun" SET "status" = 'CANCELLED', "finishedAt" = (now() AT TIME ZONE 'UTC'), "error" = 'cancelada al retirar el dominio de empleo'
WHERE "status" IN ('QUEUED', 'RUNNING');
UPDATE "AgentPlanStep" SET "status" = 'CANCELLED', "finishedAt" = (now() AT TIME ZONE 'UTC'), "currentAction" = NULL, "currentActionAt" = NULL
WHERE "status" IN ('PENDING', 'QUEUED', 'RUNNING')
  AND "planId" IN (SELECT "id" FROM "AgentPlan" WHERE "status" IN ('PROPOSED', 'APPROVED', 'RUNNING', 'NEEDS_ATTENTION'));
-- (un plan con aviso conserva su fecha de fin y su motivo; la marca va detrás)
UPDATE "AgentPlan" SET "status" = 'CANCELLED', "finishedAt" = COALESCE("finishedAt", now() AT TIME ZONE 'UTC'), "updatedAt" = (now() AT TIME ZONE 'UTC'),
  "error" = concat_ws(' · ', NULLIF("error", ''), 'cancelado al retirar el dominio de empleo')
WHERE "status" IN ('PROPOSED', 'APPROVED', 'RUNNING', 'NEEDS_ATTENTION');
UPDATE "BackgroundTask" SET "status" = 'CANCELLED', "finishedAt" = (now() AT TIME ZONE 'UTC'), "updatedAt" = (now() AT TIME ZONE 'UTC'), "error" = 'cancelada al retirar el dominio de empleo'
WHERE "status" IN ('QUEUED', 'RUNNING');

-- Conversaciones: los mensajes se conservan. La sesión de Claude no se puede
-- continuar (cambia su directorio de trabajo): el próximo mensaje abre otra.
UPDATE "AssistantSession" SET "claudeSessionId" = NULL WHERE "claudeSessionId" IS NOT NULL;
-- Un ámbito retirado queda marcado: solo lectura y sin web (RETIRED_SCOPE), nunca `all`.
UPDATE "AssistantSession" SET "scope" = 'retirada' WHERE "scope" NOT IN ('all', 'summary', 'agent', 'settings');

-- Propuestas pendientes de acciones que ya no existen.
UPDATE "ActionProposal" SET "status" = 'EXPIRED', "decidedAt" = (now() AT TIME ZONE 'UTC')
WHERE "status" = 'PENDING' AND "tool" <> 'cancel_plan';

-- Memoria: "curatedAt" marca lo que decidió la persona. Las decisiones anteriores
-- a esa columna solo constan en la auditoría. Vale la última de cada nodo: si una
-- proyección la deshizo después, se restaura en el nodo y en su relación con la
-- persona. Una corrección sin etiqueta en la auditoría no se puede comprobar ni
-- restaurar: ese nodo no se marca.
WITH "last" AS (
  SELECT DISTINCT ON ("entityId") "entityId", "action", "after"->>'label' AS "label", "occurredAt"
  FROM "AuditEvent"
  WHERE "entityType" = 'KnowledgeNode' AND "actorType" = 'PERSON'
    AND "action" IN ('knowledge.node.confirm', 'knowledge.node.correct', 'knowledge.node.reject', 'knowledge.node.obsolete')
  ORDER BY "entityId", "occurredAt" DESC, "id" DESC
), "decided" AS (
  SELECT n."id", l."occurredAt" AS "at",
    CASE l."action" WHEN 'knowledge.node.reject' THEN 'REJECTED' WHEN 'knowledge.node.obsolete' THEN 'OBSOLETE' ELSE 'CONFIRMED' END::"KnowledgeStatus" AS "status",
    CASE WHEN l."action" = 'knowledge.node.correct' THEN l."label" END AS "label"
  FROM "KnowledgeNode" n JOIN "last" l ON l."entityId" = n."id"
  WHERE n."curatedAt" IS NULL AND n."type" <> 'Person'
    AND (l."action" <> 'knowledge.node.correct' OR l."label" IS NOT NULL)
), "nodes" AS (
  UPDATE "KnowledgeNode" n SET
    "curatedAt" = d."at",
    "status" = d."status",
    "label" = COALESCE(d."label", n."label"),
    "origin" = CASE WHEN d."label" IS NULL THEN n."origin" ELSE 'USER' END,
    "validTo" = CASE WHEN d."status" = 'OBSOLETE' THEN COALESCE(n."validTo", d."at") WHEN d."status" = 'CONFIRMED' THEN NULL ELSE n."validTo" END
  FROM "decided" d WHERE d."id" = n."id"
)
UPDATE "KnowledgeEdge" e SET "status" = d."status", "updatedAt" = (now() AT TIME ZONE 'UTC')
FROM "decided" d, "KnowledgeNode" me
WHERE e."toId" = d."id" AND me."id" = e."fromId" AND me."type" = 'Person' AND e."status" <> d."status";

-- Lo que la persona curó en un tipo que sigue vivo se conserva sin
-- referencia; lo proyectado desde tablas retiradas queda obsoleto (no se borra).
UPDATE "KnowledgeNode" SET "refEntityType" = NULL, "refEntityId" = NULL
WHERE "curatedAt" IS NOT NULL AND "refEntityType" <> 'AgentPlan'
  AND "type" IN ('Technology', 'Skill', 'Language', 'Preference', 'Exclusion', 'Goal', 'Learning');
UPDATE "KnowledgeNode" SET "status" = 'OBSOLETE', "validTo" = (now() AT TIME ZONE 'UTC'), "updatedAt" = (now() AT TIME ZONE 'UTC')
WHERE "status" NOT IN ('OBSOLETE', 'REJECTED')
  AND ("type" NOT IN ('Person', 'Technology', 'Skill', 'Language', 'Preference', 'Exclusion', 'Goal', 'Learning', 'Plan', 'PlanOutcome')
    OR ("refEntityType" IS NOT NULL AND "refEntityType" <> 'AgentPlan'));
-- Los planes cancelados arriba, igual que los proyecta la aplicación: el nodo y su
-- resultado quedan obsoletos, y el valor refleja el estado final (salvo si lo
-- corrigió la persona).
UPDATE "KnowledgeNode" n SET "value" = n."value" || jsonb_build_object(
  'status', p."status"::text,
  'finishedAt', to_char(p."finishedAt", 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
  'steps', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('order', s."order", 'subagentType', s."subagentType", 'status', s."status"::text) ORDER BY s."order")
    FROM "AgentPlanStep" s WHERE s."planId" = p."id"), '[]'::jsonb))
FROM "AgentPlan" p
WHERE n."type" = 'Plan' AND n."refEntityType" = 'AgentPlan' AND n."refEntityId" = p."id" AND n."curatedAt" IS NULL
  AND p."error" LIKE '%cancelado al retirar el dominio de empleo';
UPDATE "KnowledgeEdge" SET "status" = 'OBSOLETE', "updatedAt" = (now() AT TIME ZONE 'UTC')
WHERE "relation" = 'PRODUCED' AND "status" <> 'OBSOLETE' AND "fromId" IN (
  SELECT n."id" FROM "KnowledgeNode" n JOIN "AgentPlan" p ON p."id" = n."refEntityId"
  WHERE n."type" = 'Plan' AND n."refEntityType" = 'AgentPlan' AND p."error" LIKE '%cancelado al retirar el dominio de empleo');
UPDATE "KnowledgeNode" n SET "status" = 'OBSOLETE', "validTo" = (now() AT TIME ZONE 'UTC'), "updatedAt" = (now() AT TIME ZONE 'UTC')
FROM "AgentPlan" p
WHERE n."refEntityType" = 'AgentPlan' AND n."refEntityId" = p."id" AND n."status" NOT IN ('OBSOLETE', 'REJECTED')
  AND p."error" LIKE '%cancelado al retirar el dominio de empleo';
UPDATE "KnowledgeEvent" SET "processedAt" = (now() AT TIME ZONE 'UTC'), "error" = 'descartado: dominio de empleo retirado'
WHERE "processedAt" IS NULL AND "type" NOT IN ('PLAN_CHANGED', 'KNOWLEDGE_PROPOSED');

-- Avisos de tipos que desaparecen del enum.
DELETE FROM "Notification" WHERE "kind" IN ('SEND_QUEUE', 'INTERVIEW');
-- El resto se conserva; si enlaza a una pantalla retirada, queda sin enlace.
UPDATE "Notification" SET "link" = NULL
WHERE "link" IS NOT NULL AND "link" !~ '^/((agent|assistant|settings|notifications)([/?#].*)?)?$';

-- AlterEnum
CREATE TYPE "AgentGoalKind_new" AS ENUM ('CLIENT');
ALTER TABLE "AgentGoal" ALTER COLUMN "kind" TYPE "AgentGoalKind_new" USING ('CLIENT'::"AgentGoalKind_new");
ALTER TYPE "AgentGoalKind" RENAME TO "AgentGoalKind_old";
ALTER TYPE "AgentGoalKind_new" RENAME TO "AgentGoalKind";
DROP TYPE "AgentGoalKind_old";

-- AlterEnum
CREATE TYPE "NotificationKind_new" AS ENUM ('APPROVAL_PENDING', 'PROPOSAL_PENDING', 'RUN_FAILED', 'BUDGET_EXHAUSTED', 'GOAL_COMPLETED', 'KILL_SWITCH');
ALTER TABLE "Notification" ALTER COLUMN "kind" TYPE "NotificationKind_new" USING ("kind"::text::"NotificationKind_new");
ALTER TYPE "NotificationKind" RENAME TO "NotificationKind_old";
ALTER TYPE "NotificationKind_new" RENAME TO "NotificationKind";
DROP TYPE "NotificationKind_old";

-- DropForeignKey
ALTER TABLE "PersonalProfile" DROP CONSTRAINT "PersonalProfile_profileId_fkey";

-- DropForeignKey
ALTER TABLE "ResumeMaster" DROP CONSTRAINT "ResumeMaster_profileId_fkey";

-- DropForeignKey
ALTER TABLE "ResumeBrief" DROP CONSTRAINT "ResumeBrief_profileId_fkey";

-- DropForeignKey
ALTER TABLE "ResumeDocument" DROP CONSTRAINT "ResumeDocument_profileId_fkey";

-- DropForeignKey
ALTER TABLE "ResumeDocument" DROP CONSTRAINT "ResumeDocument_opportunityId_fkey";

-- DropForeignKey
ALTER TABLE "ProfessionalFact" DROP CONSTRAINT "ProfessionalFact_profileId_fkey";

-- DropForeignKey
ALTER TABLE "ProfessionalFact" DROP CONSTRAINT "ProfessionalFact_documentId_fkey";

-- DropForeignKey
ALTER TABLE "JobPreference" DROP CONSTRAINT "JobPreference_profileId_fkey";

-- DropForeignKey
ALTER TABLE "CandidateSkill" DROP CONSTRAINT "CandidateSkill_profileId_fkey";

-- DropForeignKey
ALTER TABLE "CandidateSkill" DROP CONSTRAINT "CandidateSkill_technologyId_fkey";

-- DropForeignKey
ALTER TABLE "SearchDefinitionSource" DROP CONSTRAINT "SearchDefinitionSource_searchDefinitionId_fkey";

-- DropForeignKey
ALTER TABLE "SearchDefinitionSource" DROP CONSTRAINT "SearchDefinitionSource_sourceId_fkey";

-- DropForeignKey
ALTER TABLE "DiscoveryRun" DROP CONSTRAINT "DiscoveryRun_searchDefinitionId_fkey";

-- DropForeignKey
ALTER TABLE "DiscoveryRun" DROP CONSTRAINT "DiscoveryRun_sourceId_fkey";

-- DropForeignKey
ALTER TABLE "DiscoveryRun" DROP CONSTRAINT "DiscoveryRun_taskId_fkey";

-- DropForeignKey
ALTER TABLE "CompanyEnrichment" DROP CONSTRAINT "CompanyEnrichment_companyId_fkey";

-- DropForeignKey
ALTER TABLE "CompanyEnrichment" DROP CONSTRAINT "CompanyEnrichment_taskId_fkey";

-- DropForeignKey
ALTER TABLE "OpportunityResearch" DROP CONSTRAINT "OpportunityResearch_opportunityId_fkey";

-- DropForeignKey
ALTER TABLE "OpportunityResearch" DROP CONSTRAINT "OpportunityResearch_taskId_fkey";

-- DropForeignKey
ALTER TABLE "JobOpportunity" DROP CONSTRAINT "JobOpportunity_companyId_fkey";

-- DropForeignKey
ALTER TABLE "JobOpportunity" DROP CONSTRAINT "JobOpportunity_sourceId_fkey";

-- DropForeignKey
ALTER TABLE "JobOpportunity" DROP CONSTRAINT "JobOpportunity_duplicateOfId_fkey";

-- DropForeignKey
ALTER TABLE "CompanyTarget" DROP CONSTRAINT "CompanyTarget_companyId_fkey";

-- DropForeignKey
ALTER TABLE "CompanyTarget" DROP CONSTRAINT "CompanyTarget_searchDefinitionId_fkey";

-- DropForeignKey
ALTER TABLE "ContactChannel" DROP CONSTRAINT "ContactChannel_companyId_fkey";

-- DropForeignKey
ALTER TABLE "CompanyHiringSignal" DROP CONSTRAINT "CompanyHiringSignal_companyId_fkey";

-- DropForeignKey
ALTER TABLE "OpportunityAssessment" DROP CONSTRAINT "OpportunityAssessment_jobOpportunityId_fkey";

-- DropForeignKey
ALTER TABLE "OpportunityAssessment" DROP CONSTRAINT "OpportunityAssessment_companyTargetId_fkey";

-- DropForeignKey
ALTER TABLE "OpportunityAssessment" DROP CONSTRAINT "OpportunityAssessment_scoringConfigId_fkey";

-- DropForeignKey
ALTER TABLE "OutreachDraft" DROP CONSTRAINT "OutreachDraft_jobOpportunityId_fkey";

-- DropForeignKey
ALTER TABLE "OutreachDraft" DROP CONSTRAINT "OutreachDraft_companyTargetId_fkey";

-- DropForeignKey
ALTER TABLE "OutreachDraft" DROP CONSTRAINT "OutreachDraft_recipientChannelId_fkey";

-- DropForeignKey
ALTER TABLE "OutreachDraft" DROP CONSTRAINT "OutreachDraft_previousVersionId_fkey";

-- DropForeignKey
ALTER TABLE "OutreachApproval" DROP CONSTRAINT "OutreachApproval_draftId_fkey";

-- DropForeignKey
ALTER TABLE "QueuedSend" DROP CONSTRAINT "QueuedSend_draftId_fkey";

-- DropForeignKey
ALTER TABLE "CommunicationEvent" DROP CONSTRAINT "CommunicationEvent_draftId_fkey";

-- DropForeignKey
ALTER TABLE "CommunicationEvent" DROP CONSTRAINT "CommunicationEvent_approvalId_fkey";

-- DropForeignKey
ALTER TABLE "Application" DROP CONSTRAINT "Application_jobOpportunityId_fkey";

-- DropForeignKey
ALTER TABLE "Application" DROP CONSTRAINT "Application_companyTargetId_fkey";

-- DropForeignKey
ALTER TABLE "ApplicationArtifact" DROP CONSTRAINT "ApplicationArtifact_applicationId_fkey";

-- DropForeignKey
ALTER TABLE "SubmissionAttempt" DROP CONSTRAINT "SubmissionAttempt_applicationId_fkey";

-- DropForeignKey
ALTER TABLE "FollowUpAction" DROP CONSTRAINT "FollowUpAction_applicationId_fkey";

-- DropForeignKey
ALTER TABLE "MailContact" DROP CONSTRAINT "MailContact_contactChannelId_fkey";

-- DropForeignKey
ALTER TABLE "MailContact" DROP CONSTRAINT "MailContact_companyId_fkey";

-- DropForeignKey
ALTER TABLE "MailMessage" DROP CONSTRAINT "MailMessage_contactId_fkey";

-- DropForeignKey
ALTER TABLE "MailMessage" DROP CONSTRAINT "MailMessage_draftId_fkey";

-- DropForeignKey
ALTER TABLE "Interview" DROP CONSTRAINT "Interview_applicationId_fkey";

-- DropForeignKey
ALTER TABLE "InterviewProposal" DROP CONSTRAINT "InterviewProposal_interviewId_fkey";

-- AlterTable
ALTER TABLE "AgentGoal" DROP COLUMN "searchDefinitionIds";

-- DropTable
DROP TABLE "CandidateProfile";

-- DropTable
DROP TABLE "PersonalProfile";

-- DropTable
DROP TABLE "ResumeMaster";

-- DropTable
DROP TABLE "ResumeBrief";

-- DropTable
DROP TABLE "ResumeDocument";

-- DropTable
DROP TABLE "ProfessionalFact";

-- DropTable
DROP TABLE "JobPreference";

-- DropTable
DROP TABLE "Technology";

-- DropTable
DROP TABLE "CandidateSkill";

-- DropTable
DROP TABLE "JobSource";

-- DropTable
DROP TABLE "SearchDefinition";

-- DropTable
DROP TABLE "SearchDefinitionSource";

-- DropTable
DROP TABLE "DiscoveryRun";

-- DropTable
DROP TABLE "Company";

-- DropTable
DROP TABLE "CompanyEnrichment";

-- DropTable
DROP TABLE "OpportunityResearch";

-- DropTable
DROP TABLE "JobOpportunity";

-- DropTable
DROP TABLE "CompanyTarget";

-- DropTable
DROP TABLE "ContactChannel";

-- DropTable
DROP TABLE "Evidence";

-- DropTable
DROP TABLE "CompanyHiringSignal";

-- DropTable
DROP TABLE "ScoringConfig";

-- DropTable
DROP TABLE "OpportunityAssessment";

-- DropTable
DROP TABLE "OutreachDraft";

-- DropTable
DROP TABLE "OutreachApproval";

-- DropTable
DROP TABLE "QueuedSend";

-- DropTable
DROP TABLE "CommunicationEvent";

-- DropTable
DROP TABLE "Application";

-- DropTable
DROP TABLE "ApplicationArtifact";

-- DropTable
DROP TABLE "SubmissionAttempt";

-- DropTable
DROP TABLE "FollowUpAction";

-- DropTable
DROP TABLE "MailAccount";

-- DropTable
DROP TABLE "MailContact";

-- DropTable
DROP TABLE "MailMessage";

-- DropTable
DROP TABLE "DoNotContact";

-- DropTable
DROP TABLE "Interview";

-- DropTable
DROP TABLE "InterviewProposal";

-- DropEnum
DROP TYPE "ResumeSource";

-- DropEnum
DROP TYPE "ProfessionalFactKind";

-- DropEnum
DROP TYPE "ProfessionalFactOrigin";

-- DropEnum
DROP TYPE "ProfessionalFactStatus";

-- DropEnum
DROP TYPE "TechCategory";

-- DropEnum
DROP TYPE "SourcePath";

-- DropEnum
DROP TYPE "SourceAccess";

-- DropEnum
DROP TYPE "TriggerKind";

-- DropEnum
DROP TYPE "SourceExecutor";

-- DropEnum
DROP TYPE "SourcePurpose";

-- DropEnum
DROP TYPE "SearchFrequency";

-- DropEnum
DROP TYPE "DiscoveryRunStatus";

-- DropEnum
DROP TYPE "EnrichmentMode";

-- DropEnum
DROP TYPE "OpportunityCertainty";

-- DropEnum
DROP TYPE "OpportunityLifecycle";

-- DropEnum
DROP TYPE "CompanyTargetPath";

-- DropEnum
DROP TYPE "CompanyType";

-- DropEnum
DROP TYPE "CompanyRelationship";

-- DropEnum
DROP TYPE "CompanyTargetStatus";

-- DropEnum
DROP TYPE "CompanyDiscoveredBy";

-- DropEnum
DROP TYPE "CompanyTargetCertainty";

-- DropEnum
DROP TYPE "ProspectConfidence";

-- DropEnum
DROP TYPE "ProspectNeedKind";

-- DropEnum
DROP TYPE "ContactChannelType";

-- DropEnum
DROP TYPE "EvidenceType";

-- DropEnum
DROP TYPE "HiringSignalType";

-- DropEnum
DROP TYPE "HiringSignalConfidence";

-- DropEnum
DROP TYPE "AssessmentTargetType";

-- DropEnum
DROP TYPE "OutreachTargetType";

-- DropEnum
DROP TYPE "DraftStatus";

-- DropEnum
DROP TYPE "ApprovalChannel";

-- DropEnum
DROP TYPE "QueuedSendStatus";

-- DropEnum
DROP TYPE "CommunicationEventType";

-- DropEnum
DROP TYPE "ApplicationTargetType";

-- DropEnum
DROP TYPE "ApplicationStage";

-- DropEnum
DROP TYPE "ApplicationArtifactKind";

-- DropEnum
DROP TYPE "SubmissionChannel";

-- DropEnum
DROP TYPE "SubmissionStatus";

-- DropEnum
DROP TYPE "FollowUpStatus";

-- DropEnum
DROP TYPE "MailAccountStatus";

-- DropEnum
DROP TYPE "MailDirection";

-- DropEnum
DROP TYPE "MailSentVia";

-- DropEnum
DROP TYPE "DoNotContactKind";

-- DropEnum
DROP TYPE "DoNotContactReason";

-- DropEnum
DROP TYPE "InterviewType";

-- DropEnum
DROP TYPE "InterviewStatus";

-- DropEnum
DROP TYPE "InterviewProposalStatus";

