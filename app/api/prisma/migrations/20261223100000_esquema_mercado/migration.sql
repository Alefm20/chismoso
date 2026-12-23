-- Esquema completo: empresas, personas y permisos, catálogo, tasas, mercado,
-- tienda propia y estudio. Las tablas que ya existían pasan a snake_case (sus
-- columnas no cambian de nombre) y reciben empresa y persona sin perder filas.

-- =====================================================================
-- 1. Tipos y tablas nuevas
-- =====================================================================
-- CreateEnum
CREATE TYPE "AuditOrigin" AS ENUM ('WEB', 'ASISTENTE', 'SISTEMA');

-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('ACTIVO', 'SUSPENDIDO');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVO', 'DESACTIVADO');

-- CreateEnum
CREATE TYPE "MembershipStatus" AS ENUM ('INVITADO', 'ACTIVO', 'DESACTIVADO');

-- CreateEnum
CREATE TYPE "RiskLevel" AS ENUM ('BAJO', 'MEDIO', 'ALTO');

-- CreateEnum
CREATE TYPE "RateUsage" AS ENUM ('IMPORTACION', 'VENTAS', 'MERCADO');

-- CreateEnum
CREATE TYPE "SourceChannelType" AS ENUM ('COMPETIDOR', 'COMPRAVENTA', 'MANUAL', 'IMPORTACION');

-- CreateEnum
CREATE TYPE "SourceChannelStatus" AS ENUM ('BORRADOR', 'ANALIZANDO', 'PENDIENTE', 'ACTIVO', 'PAUSADO', 'CON_ERROR', 'ARCHIVADO');

-- CreateEnum
CREATE TYPE "StrategyStatus" AS ENUM ('BORRADOR', 'PROPUESTA', 'APROBADA', 'RETIRADA');

-- CreateEnum
CREATE TYPE "CreatedByKind" AS ENUM ('PERSONA', 'AGENTE');

-- CreateEnum
CREATE TYPE "ScrapeRunStatus" AS ENUM ('EN_CURSO', 'COMPLETADA', 'FALLIDA', 'CANCELADA');

-- CreateEnum
CREATE TYPE "RawItemStatus" AS ENUM ('PENDIENTE', 'PROCESADO', 'APARTADO', 'DUPLICADO');

-- CreateEnum
CREATE TYPE "OfferKind" AS ENUM ('OFERTA', 'SOLICITUD');

-- CreateEnum
CREATE TYPE "OfferItemType" AS ENUM ('PRODUCTO', 'SERVICIO');

-- CreateEnum
CREATE TYPE "OfferConfidence" AS ENUM ('CONFIRMADO', 'RUMOR', 'DUDOSO');

-- CreateEnum
CREATE TYPE "MatchMethod" AS ENUM ('EXACTO', 'ATRIBUTOS', 'IA', 'MANUAL');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('PENDIENTE', 'CONFIRMADO', 'RECHAZADO');

-- CreateEnum
CREATE TYPE "ChannelHealth" AS ENUM ('OK', 'DEGRADADO', 'ROTO');

-- CreateEnum
CREATE TYPE "CollectionMethod" AS ENUM ('JSON_LD', 'HTML', 'JSON_API', 'BROWSER');

-- CreateEnum
CREATE TYPE "StoreConnectionStatus" AS ENUM ('SIN_CONFIGURAR', 'CONECTADA', 'CON_ERROR');

-- CreateEnum
CREATE TYPE "StoreSyncStatus" AS ENUM ('EN_CURSO', 'COMPLETADA', 'FALLIDA');

-- CreateTable
CREATE TABLE "tenant" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "is_principal" BOOLEAN NOT NULL DEFAULT false,
    "status" "TenantStatus" NOT NULL DEFAULT 'ACTIVO',
    "base_currency" CHAR(3) NOT NULL DEFAULT 'USD',
    "timezone" TEXT NOT NULL DEFAULT 'America/Havana',
    "country" CHAR(2) NOT NULL DEFAULT 'CU',
    "settings" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "tenant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user" (
    "id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT,
    "password_hash" TEXT,
    "email_verified" TIMESTAMP(3),
    "image" TEXT,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVO',
    "last_login_at" TIMESTAMP(3),
    "session_version" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "user_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role" (
    "id" UUID NOT NULL,
    "tenant_id" UUID,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "is_template" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "role_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "permission" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "risk" "RiskLevel" NOT NULL DEFAULT 'BAJO',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "permission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "role_permission" (
    "role_id" UUID NOT NULL,
    "permission_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "role_permission_pkey" PRIMARY KEY ("role_id","permission_id")
);

-- CreateTable
CREATE TABLE "membership" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "status" "MembershipStatus" NOT NULL DEFAULT 'INVITADO',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "membership_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "account" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_account_id" TEXT NOT NULL,
    "refresh_token" TEXT,
    "access_token" TEXT,
    "expires_at" INTEGER,
    "token_type" TEXT,
    "scope" TEXT,
    "id_token" TEXT,
    "session_state" TEXT,

    CONSTRAINT "account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "session" (
    "id" UUID NOT NULL,
    "session_token" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "verification_token" (
    "identifier" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "expires" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "verification_token_pkey" PRIMARY KEY ("identifier","token")
);

-- CreateTable
CREATE TABLE "invitation" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "role_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "invited_by" UUID,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "accepted_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invitation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_reset_token" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_token_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "comparable_unit" TEXT NOT NULL,
    "attribute_schema" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "market_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "category" (
    "id" UUID NOT NULL,
    "market_id" UUID NOT NULL,
    "parent_id" UUID,
    "name" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "master_product" (
    "id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "brand" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "attributes" JSONB NOT NULL DEFAULT '{}',
    "comparable_qty" DECIMAL(18,4),
    "aliases" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "master_product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_product" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "master_product_id" UUID,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "supplier_id" UUID,
    "stock_on_hand" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "stock_in_transit" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "avg_landed_cost_usd" DECIMAL(18,4),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "tenant_product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_rate_series" (
    "id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "exchange_rate_series_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "exchange_rate" (
    "id" UUID NOT NULL,
    "series_id" UUID NOT NULL,
    "from" CHAR(3) NOT NULL,
    "to" CHAR(3) NOT NULL,
    "rate" DECIMAL(18,4) NOT NULL,
    "date" DATE NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "exchange_rate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_rate_usage" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "usage" "RateUsage" NOT NULL,
    "series_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "tenant_rate_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "competitor" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "province" TEXT,
    "channels" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "payment" TEXT,
    "delivery" TEXT,
    "warranty" TEXT,
    "brands" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "website" TEXT,
    "categories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "health" "ChannelHealth",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "competitor_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "competitor_contact" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "competitor_id" UUID NOT NULL,
    "name_enc" BYTEA,
    "phone_enc" BYTEA,
    "email_enc" BYTEA,
    "phone_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "competitor_contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_channel" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "base_url" TEXT NOT NULL,
    "scope_key" TEXT NOT NULL DEFAULT '',
    "type" "SourceChannelType" NOT NULL,
    "zone" TEXT,
    "currency" CHAR(3),
    "frequency" TEXT,
    "status" "SourceChannelStatus" NOT NULL DEFAULT 'BORRADOR',
    "start_urls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "credentials_enc" BYTEA,
    "limits" JSONB NOT NULL DEFAULT '{}',
    "daily_hour" INTEGER,
    "timezone" TEXT NOT NULL DEFAULT 'America/Havana',
    "health" "ChannelHealth",
    "method" "CollectionMethod",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "source_channel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "strategy" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "json" JSONB NOT NULL,
    "status" "StrategyStatus" NOT NULL DEFAULT 'BORRADOR',
    "is_active" BOOLEAN NOT NULL DEFAULT false,
    "created_by" "CreatedByKind" NOT NULL,
    "approved_by" UUID,
    "approved_at" TIMESTAMP(3),
    "parent_version" INTEGER,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "strategy_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recipe_test" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "strategy_id" UUID NOT NULL,
    "sample" JSONB NOT NULL,
    "metrics" JSONB NOT NULL,
    "created_by" "CreatedByKind" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recipe_test_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scrape_run" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "strategy_id" UUID,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),
    "status" "ScrapeRunStatus" NOT NULL DEFAULT 'EN_CURSO',
    "pages_visited" INTEGER NOT NULL DEFAULT 0,
    "items_extracted" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "scrape_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "raw_item" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "url" TEXT NOT NULL,
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "payload" JSONB NOT NULL,
    "status" "RawItemStatus" NOT NULL DEFAULT 'PENDIENTE',
    "offer_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "raw_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offer" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "channel_id" UUID NOT NULL,
    "competitor_id" UUID,
    "external_id" TEXT NOT NULL,
    "kind" "OfferKind" NOT NULL DEFAULT 'OFERTA',
    "item_type" "OfferItemType" NOT NULL DEFAULT 'PRODUCTO',
    "title" TEXT NOT NULL,
    "seller_name" TEXT,
    "seller_phone_enc" BYTEA,
    "phone_hash" TEXT,
    "seller_name_enc" BYTEA,
    "province" TEXT,
    "current_price" DECIMAL(18,4),
    "currency" CHAR(3),
    "current_price_usd" DECIMAL(18,4),
    "note" TEXT,
    "condition" TEXT,
    "url" TEXT,
    "confidence" "OfferConfidence" NOT NULL DEFAULT 'DUDOSO',
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "offer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offer_price_history" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "offer_id" UUID NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "amount_usd" DECIMAL(18,4),
    "rate" DECIMAL(18,4),
    "date" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "run_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "offer_price_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cleaning_rule" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "pattern" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "cleaning_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "classification_label" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "key" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "pattern" TEXT,
    "action" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "classification_label_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offer_product_match" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "offer_id" UUID NOT NULL,
    "master_product_id" UUID NOT NULL,
    "method" "MatchMethod" NOT NULL,
    "confidence" DECIMAL(7,4) NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'PENDIENTE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offer_product_match_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_connection" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "base_url" TEXT NOT NULL,
    "status" "StoreConnectionStatus" NOT NULL DEFAULT 'SIN_CONFIGURAR',
    "last_sync_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_connection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_sync_run" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ended_at" TIMESTAMP(3),
    "status" "StoreSyncStatus" NOT NULL DEFAULT 'EN_CURSO',
    "products_seen" INTEGER NOT NULL DEFAULT 0,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_sync_run_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_product" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "slug" TEXT,
    "sku" TEXT,
    "name" TEXT NOT NULL,
    "brand" TEXT,
    "category" TEXT,
    "tenant_product_id" UUID,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_product_snapshot" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "store_product_id" UUID NOT NULL,
    "sync_run_id" UUID,
    "day" DATE NOT NULL,
    "price" DECIMAL(18,4),
    "sale_price" DECIMAL(18,4),
    "currency" CHAR(3),
    "stock" DECIMAL(18,4),
    "sold" DECIMAL(18,4),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_product_snapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_daily_stat" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "market_id" UUID NOT NULL,
    "category_id" UUID,
    "master_product_id" UUID,
    "competitor_id" UUID,
    "offers" INTEGER NOT NULL,
    "sellers" INTEGER NOT NULL,
    "min_usd" DECIMAL(18,4),
    "median_usd" DECIMAL(18,4),
    "max_usd" DECIMAL(18,4),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "market_daily_stat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "market_report" (
    "id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "market_id" UUID,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "figures" JSONB NOT NULL DEFAULT '{}',
    "sources" JSONB NOT NULL DEFAULT '[]',
    "period_from" DATE NOT NULL,
    "period_to" DATE NOT NULL,
    "created_by" "CreatedByKind" NOT NULL,
    "user_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "archived_at" TIMESTAMP(3),

    CONSTRAINT "market_report_pkey" PRIMARY KEY ("id")
);

-- Hora local de la lectura diaria.
ALTER TABLE "source_channel" ADD CONSTRAINT "source_channel_daily_hour_check" CHECK ("daily_hour" BETWEEN 0 AND 23);

-- =====================================================================
-- 2. Ingenius y la empresa por defecto de las tablas que ya existían
-- =====================================================================
INSERT INTO "tenant" ("id", "name", "slug", "is_principal", "updated_at")
VALUES (gen_random_uuid(), 'Ingenius', 'ingenius', true, timezone('UTC', now()));

-- La empresa de la transacción (app.tenant_id, la fija TenantDb.run). Sin ella,
-- la principal: solo sirve a un rol que se salte RLS (migraciones y el código
-- que aún no usa TenantDb); al rol de la app se lo rechaza la política.
CREATE FUNCTION public.app_default_tenant_id() RETURNS uuid
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(
    NULLIF(current_setting('app.tenant_id', true), '')::uuid,
    (SELECT t.id FROM public.tenant t WHERE t.is_principal AND t.archived_at IS NULL ORDER BY t.created_at, t.id LIMIT 1)
  )
$$;

-- =====================================================================
-- 3. Tablas que ya existían: nombre, empresa y persona. El valor por defecto
--    asigna a Ingenius todas sus filas.
-- =====================================================================
ALTER TABLE "AuditEvent" RENAME TO "audit_event";
ALTER TABLE "BackgroundTask" RENAME TO "background_task";
ALTER TABLE "ActionProposal" RENAME TO "action_proposal";
ALTER TABLE "AssistantSession" RENAME TO "assistant_session";
ALTER TABLE "AssistantAttachment" RENAME TO "assistant_attachment";
ALTER TABLE "AssistantMessage" RENAME TO "assistant_message";
ALTER TABLE "KnowledgeNode" RENAME TO "knowledge_node";
ALTER TABLE "KnowledgeEdge" RENAME TO "knowledge_edge";
ALTER TABLE "KnowledgeEvent" RENAME TO "knowledge_event";
ALTER TABLE "AgentGoal" RENAME TO "agent_goal";
ALTER TABLE "AgentRun" RENAME TO "agent_run";
ALTER TABLE "AgentRunStep" RENAME TO "agent_run_step";
ALTER TABLE "AgentPlan" RENAME TO "agent_plan";
ALTER TABLE "AgentPlanStep" RENAME TO "agent_plan_step";
ALTER TABLE "AgentPlanStepAction" RENAME TO "agent_plan_step_action";
ALTER TABLE "SystemSettings" RENAME TO "system_settings";
ALTER TABLE "Notification" RENAME TO "notification";

-- DropIndex
DROP INDEX "BackgroundTask_idempotencyKey_key";

-- DropIndex
DROP INDEX "KnowledgeEvent_idempotencyKey_key";

-- DropIndex
DROP INDEX "Notification_dedupeKey_key";

-- AlterTable
ALTER TABLE "action_proposal" ADD COLUMN "decided_by" UUID,
ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id(),
ADD COLUMN "user_id" UUID;
ALTER TABLE "action_proposal" RENAME CONSTRAINT "ActionProposal_pkey" TO "action_proposal_pkey";

-- AlterTable
ALTER TABLE "agent_goal" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id(),
ADD COLUMN "user_id" UUID;
ALTER TABLE "agent_goal" RENAME CONSTRAINT "AgentGoal_pkey" TO "agent_goal_pkey";

-- AlterTable
ALTER TABLE "agent_plan" ADD COLUMN "approved_by" UUID,
ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id(),
ADD COLUMN "user_id" UUID;
ALTER TABLE "agent_plan" RENAME CONSTRAINT "AgentPlan_pkey" TO "agent_plan_pkey";

-- AlterTable
ALTER TABLE "agent_plan_step" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id();
ALTER TABLE "agent_plan_step" RENAME CONSTRAINT "AgentPlanStep_pkey" TO "agent_plan_step_pkey";

-- AlterTable
ALTER TABLE "agent_plan_step_action" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id();
ALTER TABLE "agent_plan_step_action" RENAME CONSTRAINT "AgentPlanStepAction_pkey" TO "agent_plan_step_action_pkey";

-- AlterTable
ALTER TABLE "agent_run" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id();
ALTER TABLE "agent_run" RENAME CONSTRAINT "AgentRun_pkey" TO "agent_run_pkey";

-- AlterTable
ALTER TABLE "agent_run_step" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id();
ALTER TABLE "agent_run_step" RENAME CONSTRAINT "AgentRunStep_pkey" TO "agent_run_step_pkey";

-- AlterTable
ALTER TABLE "assistant_attachment" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id();
ALTER TABLE "assistant_attachment" RENAME CONSTRAINT "AssistantAttachment_pkey" TO "assistant_attachment_pkey";

-- AlterTable
ALTER TABLE "assistant_message" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id();
ALTER TABLE "assistant_message" RENAME CONSTRAINT "AssistantMessage_pkey" TO "assistant_message_pkey";

-- AlterTable
ALTER TABLE "assistant_session" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id(),
ADD COLUMN "user_id" UUID;
ALTER TABLE "assistant_session" RENAME CONSTRAINT "AssistantSession_pkey" TO "assistant_session_pkey";

-- AlterTable
ALTER TABLE "audit_event" ADD COLUMN "ip" TEXT,
ADD COLUMN "origin" "AuditOrigin",
ADD COLUMN "proposal_id" TEXT,
ADD COLUMN "session_id" TEXT,
ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id(),
ADD COLUMN "user_id" UUID;
ALTER TABLE "audit_event" RENAME CONSTRAINT "AuditEvent_pkey" TO "audit_event_pkey";

-- AlterTable
ALTER TABLE "background_task" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id(),
ADD COLUMN "user_id" UUID;
ALTER TABLE "background_task" RENAME CONSTRAINT "BackgroundTask_pkey" TO "background_task_pkey";

-- AlterTable
ALTER TABLE "knowledge_edge" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id();
ALTER TABLE "knowledge_edge" RENAME CONSTRAINT "KnowledgeEdge_pkey" TO "knowledge_edge_pkey";

-- AlterTable
ALTER TABLE "knowledge_event" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id(),
ADD COLUMN "user_id" UUID;
ALTER TABLE "knowledge_event" RENAME CONSTRAINT "KnowledgeEvent_pkey" TO "knowledge_event_pkey";

-- AlterTable
ALTER TABLE "knowledge_node" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id(),
ADD COLUMN "user_id" UUID;
ALTER TABLE "knowledge_node" RENAME CONSTRAINT "KnowledgeNode_pkey" TO "knowledge_node_pkey";

-- AlterTable
ALTER TABLE "notification" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id(),
ADD COLUMN "user_id" UUID;
ALTER TABLE "notification" RENAME CONSTRAINT "Notification_pkey" TO "notification_pkey";

-- AlterTable
ALTER TABLE "system_settings" ADD COLUMN "tenant_id" UUID NOT NULL DEFAULT app_default_tenant_id(),
ADD COLUMN "updated_by" UUID,
ALTER COLUMN "id" DROP DEFAULT;
ALTER TABLE "system_settings" RENAME CONSTRAINT "SystemSettings_pkey" TO "system_settings_pkey";

-- Origen de lo ya auditado (antes de que la tabla sea solo-añadir).
UPDATE "audit_event" SET "origin" = CASE "actorType"
  WHEN 'PERSON' THEN 'WEB'::"AuditOrigin" WHEN 'AGENT' THEN 'ASISTENTE'::"AuditOrigin" ELSE 'SISTEMA'::"AuditOrigin" END;

-- =====================================================================
-- 4. Índices y claves ajenas
-- =====================================================================
-- CreateIndex
CREATE UNIQUE INDEX "tenant_slug_key" ON "tenant"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "user_email_key" ON "user"("email");

-- CreateIndex
CREATE INDEX "role_tenant_id_idx" ON "role"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "role_tenant_id_key_key" ON "role"("tenant_id", "key");

-- CreateIndex
CREATE UNIQUE INDEX "permission_key_key" ON "permission"("key");

-- CreateIndex
CREATE INDEX "membership_tenant_id_idx" ON "membership"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "membership_user_id_tenant_id_key" ON "membership"("user_id", "tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "account_provider_provider_account_id_key" ON "account"("provider", "provider_account_id");

-- CreateIndex
CREATE UNIQUE INDEX "session_session_token_key" ON "session"("session_token");

-- CreateIndex
CREATE UNIQUE INDEX "verification_token_token_key" ON "verification_token"("token");

-- CreateIndex
CREATE UNIQUE INDEX "invitation_token_hash_key" ON "invitation"("token_hash");

-- CreateIndex
CREATE INDEX "invitation_tenant_id_idx" ON "invitation"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "password_reset_token_token_hash_key" ON "password_reset_token"("token_hash");

-- CreateIndex
CREATE INDEX "password_reset_token_user_id_idx" ON "password_reset_token"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "market_key_key" ON "market"("key");

-- CreateIndex
CREATE UNIQUE INDEX "category_path_key" ON "category"("path");

-- CreateIndex
CREATE INDEX "category_market_id_idx" ON "category"("market_id");

-- CreateIndex
CREATE INDEX "category_parent_id_idx" ON "category"("parent_id");

-- CreateIndex
CREATE INDEX "master_product_category_id_idx" ON "master_product"("category_id");

-- CreateIndex
CREATE UNIQUE INDEX "master_product_brand_model_key" ON "master_product"("brand", "model");

-- CreateIndex
CREATE INDEX "tenant_product_tenant_id_idx" ON "tenant_product"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_product_tenant_id_sku_key" ON "tenant_product"("tenant_id", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "exchange_rate_series_key_key" ON "exchange_rate_series"("key");

-- CreateIndex
CREATE INDEX "exchange_rate_series_id_date_idx" ON "exchange_rate"("series_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "exchange_rate_series_id_from_to_date_key" ON "exchange_rate"("series_id", "from", "to", "date");

-- CreateIndex
CREATE INDEX "tenant_rate_usage_tenant_id_idx" ON "tenant_rate_usage"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_rate_usage_tenant_id_usage_key" ON "tenant_rate_usage"("tenant_id", "usage");

-- CreateIndex
CREATE INDEX "competitor_tenant_id_idx" ON "competitor"("tenant_id");

-- CreateIndex
CREATE INDEX "competitor_contact_tenant_id_idx" ON "competitor_contact"("tenant_id");

-- CreateIndex
CREATE INDEX "competitor_contact_competitor_id_idx" ON "competitor_contact"("competitor_id");

-- CreateIndex
CREATE INDEX "competitor_contact_tenant_id_phone_hash_idx" ON "competitor_contact"("tenant_id", "phone_hash");

-- CreateIndex
CREATE INDEX "source_channel_tenant_id_idx" ON "source_channel"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "source_channel_tenant_id_base_url_scope_key_key" ON "source_channel"("tenant_id", "base_url", "scope_key");

-- CreateIndex
CREATE INDEX "strategy_tenant_id_idx" ON "strategy"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "strategy_channel_id_version_key" ON "strategy"("channel_id", "version");

-- CreateIndex
CREATE INDEX "recipe_test_tenant_id_idx" ON "recipe_test"("tenant_id");

-- CreateIndex
CREATE INDEX "recipe_test_strategy_id_created_at_idx" ON "recipe_test"("strategy_id", "created_at");

-- CreateIndex
CREATE INDEX "scrape_run_tenant_id_idx" ON "scrape_run"("tenant_id");

-- CreateIndex
CREATE INDEX "scrape_run_channel_id_started_at_idx" ON "scrape_run"("channel_id", "started_at");

-- CreateIndex
CREATE INDEX "raw_item_tenant_id_idx" ON "raw_item"("tenant_id");

-- CreateIndex
CREATE INDEX "raw_item_run_id_idx" ON "raw_item"("run_id");

-- CreateIndex
CREATE INDEX "offer_tenant_id_idx" ON "offer"("tenant_id");

-- CreateIndex
CREATE INDEX "offer_tenant_id_channel_id_last_seen_at_idx" ON "offer"("tenant_id", "channel_id", "last_seen_at");

-- CreateIndex
CREATE INDEX "offer_tenant_id_phone_hash_idx" ON "offer"("tenant_id", "phone_hash");

-- CreateIndex
CREATE UNIQUE INDEX "offer_channel_id_external_id_key" ON "offer"("channel_id", "external_id");

-- CreateIndex
CREATE INDEX "offer_price_history_tenant_id_idx" ON "offer_price_history"("tenant_id");

-- CreateIndex
CREATE INDEX "offer_price_history_offer_id_date_idx" ON "offer_price_history"("offer_id", "date");

-- CreateIndex
CREATE INDEX "cleaning_rule_tenant_id_idx" ON "cleaning_rule"("tenant_id");

-- CreateIndex
CREATE INDEX "classification_label_tenant_id_idx" ON "classification_label"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "classification_label_tenant_id_key_key" ON "classification_label"("tenant_id", "key");

-- CreateIndex
CREATE INDEX "offer_product_match_tenant_id_idx" ON "offer_product_match"("tenant_id");

-- CreateIndex
CREATE INDEX "offer_product_match_tenant_id_status_idx" ON "offer_product_match"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "offer_product_match_offer_id_master_product_id_key" ON "offer_product_match"("offer_id", "master_product_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_connection_tenant_id_base_url_key" ON "store_connection"("tenant_id", "base_url");

-- CreateIndex
CREATE INDEX "store_sync_run_tenant_id_idx" ON "store_sync_run"("tenant_id");

-- CreateIndex
CREATE INDEX "store_sync_run_connection_id_started_at_idx" ON "store_sync_run"("connection_id", "started_at");

-- CreateIndex
CREATE INDEX "store_product_tenant_id_sku_idx" ON "store_product"("tenant_id", "sku");

-- CreateIndex
CREATE INDEX "store_product_tenant_product_id_idx" ON "store_product"("tenant_product_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_product_connection_id_external_id_key" ON "store_product"("connection_id", "external_id");

-- CreateIndex
CREATE INDEX "store_product_snapshot_tenant_id_day_idx" ON "store_product_snapshot"("tenant_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "store_product_snapshot_store_product_id_day_key" ON "store_product_snapshot"("store_product_id", "day");

-- CreateIndex
CREATE INDEX "market_daily_stat_tenant_id_master_product_id_day_idx" ON "market_daily_stat"("tenant_id", "master_product_id", "day");

-- CreateIndex
CREATE UNIQUE INDEX "market_daily_stat_day_key" ON "market_daily_stat"("tenant_id", "day", "market_id", "category_id", "master_product_id", "competitor_id") NULLS NOT DISTINCT;

-- CreateIndex
CREATE INDEX "market_report_tenant_id_created_at_idx" ON "market_report"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "action_proposal_tenant_id_status_createdAt_idx" ON "action_proposal"("tenant_id", "status", "createdAt");

-- CreateIndex
CREATE INDEX "agent_goal_tenant_id_status_idx" ON "agent_goal"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "agent_plan_tenant_id_status_createdAt_idx" ON "agent_plan"("tenant_id", "status", "createdAt");

-- CreateIndex
CREATE INDEX "agent_plan_step_tenant_id_idx" ON "agent_plan_step"("tenant_id");

-- CreateIndex
CREATE INDEX "agent_plan_step_action_tenant_id_idx" ON "agent_plan_step_action"("tenant_id");

-- CreateIndex
CREATE INDEX "agent_run_tenant_id_createdAt_idx" ON "agent_run"("tenant_id", "createdAt");

-- CreateIndex
CREATE INDEX "agent_run_step_tenant_id_idx" ON "agent_run_step"("tenant_id");

-- CreateIndex
CREATE INDEX "assistant_attachment_tenant_id_idx" ON "assistant_attachment"("tenant_id");

-- CreateIndex
CREATE INDEX "assistant_message_tenant_id_idx" ON "assistant_message"("tenant_id");

-- CreateIndex
CREATE INDEX "assistant_session_tenant_id_user_id_updatedAt_idx" ON "assistant_session"("tenant_id", "user_id", "updatedAt");

-- CreateIndex
CREATE INDEX "audit_event_tenant_id_occurredAt_idx" ON "audit_event"("tenant_id", "occurredAt");

-- CreateIndex
CREATE INDEX "audit_event_tenant_id_entityType_entityId_idx" ON "audit_event"("tenant_id", "entityType", "entityId");

-- CreateIndex
CREATE UNIQUE INDEX "background_task_tenant_id_idempotencyKey_key" ON "background_task"("tenant_id", "idempotencyKey");

-- CreateIndex
CREATE INDEX "knowledge_edge_tenant_id_idx" ON "knowledge_edge"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_event_tenant_id_idempotencyKey_key" ON "knowledge_event"("tenant_id", "idempotencyKey");

-- CreateIndex
CREATE UNIQUE INDEX "knowledge_node_tenant_id_type_key_key" ON "knowledge_node"("tenant_id", "type", "key");

-- CreateIndex
CREATE INDEX "notification_tenant_id_user_id_readAt_idx" ON "notification"("tenant_id", "user_id", "readAt");

-- CreateIndex
CREATE UNIQUE INDEX "notification_tenant_id_dedupeKey_key" ON "notification"("tenant_id", "dedupeKey");

-- CreateIndex
CREATE UNIQUE INDEX "system_settings_tenant_id_key" ON "system_settings"("tenant_id");

-- RenameForeignKey
ALTER TABLE "agent_plan_step" RENAME CONSTRAINT "AgentPlanStep_agentRunStepId_fkey" TO "agent_plan_step_agentRunStepId_fkey";

-- RenameForeignKey
ALTER TABLE "agent_plan_step" RENAME CONSTRAINT "AgentPlanStep_planId_fkey" TO "agent_plan_step_planId_fkey";

-- RenameForeignKey
ALTER TABLE "agent_plan_step_action" RENAME CONSTRAINT "AgentPlanStepAction_stepId_fkey" TO "agent_plan_step_action_stepId_fkey";

-- RenameForeignKey
ALTER TABLE "agent_run" RENAME CONSTRAINT "AgentRun_backgroundTaskId_fkey" TO "agent_run_backgroundTaskId_fkey";

-- RenameForeignKey
ALTER TABLE "agent_run" RENAME CONSTRAINT "AgentRun_goalId_fkey" TO "agent_run_goalId_fkey";

-- RenameForeignKey
ALTER TABLE "agent_run_step" RENAME CONSTRAINT "AgentRunStep_runId_fkey" TO "agent_run_step_runId_fkey";

-- RenameForeignKey
ALTER TABLE "assistant_attachment" RENAME CONSTRAINT "AssistantAttachment_sessionId_fkey" TO "assistant_attachment_sessionId_fkey";

-- RenameForeignKey
ALTER TABLE "assistant_message" RENAME CONSTRAINT "AssistantMessage_sessionId_fkey" TO "assistant_message_sessionId_fkey";

-- RenameForeignKey
ALTER TABLE "knowledge_edge" RENAME CONSTRAINT "KnowledgeEdge_fromId_fkey" TO "knowledge_edge_fromId_fkey";

-- RenameForeignKey
ALTER TABLE "knowledge_edge" RENAME CONSTRAINT "KnowledgeEdge_toId_fkey" TO "knowledge_edge_toId_fkey";

-- RenameIndex
ALTER INDEX "ActionProposal_sessionId_idx" RENAME TO "action_proposal_sessionId_idx";

-- RenameIndex
ALTER INDEX "ActionProposal_status_createdAt_idx" RENAME TO "action_proposal_status_createdAt_idx";

-- RenameIndex
ALTER INDEX "AgentGoal_status_idx" RENAME TO "agent_goal_status_idx";

-- RenameIndex
ALTER INDEX "AgentPlan_sessionId_idx" RENAME TO "agent_plan_sessionId_idx";

-- RenameIndex
ALTER INDEX "AgentPlan_status_createdAt_idx" RENAME TO "agent_plan_status_createdAt_idx";

-- RenameIndex
ALTER INDEX "AgentPlanStep_agentRunStepId_key" RENAME TO "agent_plan_step_agentRunStepId_key";

-- RenameIndex
ALTER INDEX "AgentPlanStep_planId_order_key" RENAME TO "agent_plan_step_planId_order_key";

-- RenameIndex
ALTER INDEX "AgentPlanStep_status_idx" RENAME TO "agent_plan_step_status_idx";

-- RenameIndex
ALTER INDEX "AgentPlanStepAction_stepId_startedAt_idx" RENAME TO "agent_plan_step_action_stepId_startedAt_idx";

-- RenameIndex
ALTER INDEX "AgentPlanStepAction_stepId_toolUseId_key" RENAME TO "agent_plan_step_action_stepId_toolUseId_key";

-- RenameIndex
ALTER INDEX "AgentRun_backgroundTaskId_key" RENAME TO "agent_run_backgroundTaskId_key";

-- RenameIndex
ALTER INDEX "AgentRun_goalId_window_key" RENAME TO "agent_run_goalId_window_key";

-- RenameIndex
ALTER INDEX "AgentRun_status_createdAt_idx" RENAME TO "agent_run_status_createdAt_idx";

-- RenameIndex
ALTER INDEX "AgentRunStep_runId_order_key" RENAME TO "agent_run_step_runId_order_key";

-- RenameIndex
ALTER INDEX "AssistantAttachment_sessionId_idx" RENAME TO "assistant_attachment_sessionId_idx";

-- RenameIndex
ALTER INDEX "AssistantMessage_sessionId_createdAt_idx" RENAME TO "assistant_message_sessionId_createdAt_idx";

-- RenameIndex
ALTER INDEX "AssistantSession_updatedAt_idx" RENAME TO "assistant_session_updatedAt_idx";

-- RenameIndex
ALTER INDEX "AuditEvent_entityType_entityId_idx" RENAME TO "audit_event_entityType_entityId_idx";

-- RenameIndex
ALTER INDEX "AuditEvent_occurredAt_idx" RENAME TO "audit_event_occurredAt_idx";

-- RenameIndex
ALTER INDEX "BackgroundTask_status_idx" RENAME TO "background_task_status_idx";

-- RenameIndex
ALTER INDEX "BackgroundTask_type_idx" RENAME TO "background_task_type_idx";

-- RenameIndex
ALTER INDEX "KnowledgeEdge_fromId_relation_toId_key" RENAME TO "knowledge_edge_fromId_relation_toId_key";

-- RenameIndex
ALTER INDEX "KnowledgeEdge_toId_idx" RENAME TO "knowledge_edge_toId_idx";

-- RenameIndex
ALTER INDEX "KnowledgeEvent_processedAt_occurredAt_idx" RENAME TO "knowledge_event_processedAt_occurredAt_idx";

-- RenameIndex
ALTER INDEX "KnowledgeNode_layer_idx" RENAME TO "knowledge_node_layer_idx";

-- RenameIndex
ALTER INDEX "KnowledgeNode_refEntityType_refEntityId_idx" RENAME TO "knowledge_node_refEntityType_refEntityId_idx";

-- RenameIndex
ALTER INDEX "KnowledgeNode_status_idx" RENAME TO "knowledge_node_status_idx";

-- RenameIndex
ALTER INDEX "KnowledgeNode_type_key_key" RENAME TO "knowledge_node_type_key_key";

-- RenameIndex
ALTER INDEX "KnowledgeNode_updatedAt_idx" RENAME TO "knowledge_node_updatedAt_idx";

-- RenameIndex
ALTER INDEX "Notification_readAt_createdAt_idx" RENAME TO "notification_readAt_createdAt_idx";

-- AddForeignKey
ALTER TABLE "audit_event" ADD CONSTRAINT "audit_event_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_event" ADD CONSTRAINT "audit_event_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "background_task" ADD CONSTRAINT "background_task_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "background_task" ADD CONSTRAINT "background_task_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "action_proposal" ADD CONSTRAINT "action_proposal_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "action_proposal" ADD CONSTRAINT "action_proposal_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_session" ADD CONSTRAINT "assistant_session_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_session" ADD CONSTRAINT "assistant_session_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_attachment" ADD CONSTRAINT "assistant_attachment_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assistant_message" ADD CONSTRAINT "assistant_message_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_node" ADD CONSTRAINT "knowledge_node_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_node" ADD CONSTRAINT "knowledge_node_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_edge" ADD CONSTRAINT "knowledge_edge_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_event" ADD CONSTRAINT "knowledge_event_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "knowledge_event" ADD CONSTRAINT "knowledge_event_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_goal" ADD CONSTRAINT "agent_goal_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_goal" ADD CONSTRAINT "agent_goal_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_run" ADD CONSTRAINT "agent_run_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_run_step" ADD CONSTRAINT "agent_run_step_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_plan" ADD CONSTRAINT "agent_plan_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_plan" ADD CONSTRAINT "agent_plan_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_plan_step" ADD CONSTRAINT "agent_plan_step_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_plan_step_action" ADD CONSTRAINT "agent_plan_step_action_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "system_settings" ADD CONSTRAINT "system_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification" ADD CONSTRAINT "notification_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role" ADD CONSTRAINT "role_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permission" ADD CONSTRAINT "role_permission_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership" ADD CONSTRAINT "membership_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership" ADD CONSTRAINT "membership_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "membership" ADD CONSTRAINT "membership_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "account" ADD CONSTRAINT "account_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "session" ADD CONSTRAINT "session_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_reset_token" ADD CONSTRAINT "password_reset_token_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category" ADD CONSTRAINT "category_market_id_fkey" FOREIGN KEY ("market_id") REFERENCES "market"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "category" ADD CONSTRAINT "category_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "master_product" ADD CONSTRAINT "master_product_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_product" ADD CONSTRAINT "tenant_product_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_product" ADD CONSTRAINT "tenant_product_master_product_id_fkey" FOREIGN KEY ("master_product_id") REFERENCES "master_product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "exchange_rate" ADD CONSTRAINT "exchange_rate_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "exchange_rate_series"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_rate_usage" ADD CONSTRAINT "tenant_rate_usage_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_rate_usage" ADD CONSTRAINT "tenant_rate_usage_series_id_fkey" FOREIGN KEY ("series_id") REFERENCES "exchange_rate_series"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "competitor" ADD CONSTRAINT "competitor_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "competitor_contact" ADD CONSTRAINT "competitor_contact_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "competitor_contact" ADD CONSTRAINT "competitor_contact_competitor_id_fkey" FOREIGN KEY ("competitor_id") REFERENCES "competitor"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_channel" ADD CONSTRAINT "source_channel_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strategy" ADD CONSTRAINT "strategy_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "strategy" ADD CONSTRAINT "strategy_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "source_channel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipe_test" ADD CONSTRAINT "recipe_test_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recipe_test" ADD CONSTRAINT "recipe_test_strategy_id_fkey" FOREIGN KEY ("strategy_id") REFERENCES "strategy"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scrape_run" ADD CONSTRAINT "scrape_run_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scrape_run" ADD CONSTRAINT "scrape_run_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "source_channel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scrape_run" ADD CONSTRAINT "scrape_run_strategy_id_fkey" FOREIGN KEY ("strategy_id") REFERENCES "strategy"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_item" ADD CONSTRAINT "raw_item_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_item" ADD CONSTRAINT "raw_item_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "scrape_run"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "raw_item" ADD CONSTRAINT "raw_item_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "offer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer" ADD CONSTRAINT "offer_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer" ADD CONSTRAINT "offer_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "source_channel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer" ADD CONSTRAINT "offer_competitor_id_fkey" FOREIGN KEY ("competitor_id") REFERENCES "competitor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_price_history" ADD CONSTRAINT "offer_price_history_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_price_history" ADD CONSTRAINT "offer_price_history_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_price_history" ADD CONSTRAINT "offer_price_history_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "scrape_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cleaning_rule" ADD CONSTRAINT "cleaning_rule_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "classification_label" ADD CONSTRAINT "classification_label_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_product_match" ADD CONSTRAINT "offer_product_match_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_product_match" ADD CONSTRAINT "offer_product_match_offer_id_fkey" FOREIGN KEY ("offer_id") REFERENCES "offer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_product_match" ADD CONSTRAINT "offer_product_match_master_product_id_fkey" FOREIGN KEY ("master_product_id") REFERENCES "master_product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_connection" ADD CONSTRAINT "store_connection_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_sync_run" ADD CONSTRAINT "store_sync_run_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_sync_run" ADD CONSTRAINT "store_sync_run_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "store_connection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_product" ADD CONSTRAINT "store_product_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_product" ADD CONSTRAINT "store_product_connection_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "store_connection"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_product" ADD CONSTRAINT "store_product_tenant_product_id_fkey" FOREIGN KEY ("tenant_product_id") REFERENCES "tenant_product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_product_snapshot" ADD CONSTRAINT "store_product_snapshot_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_product_snapshot" ADD CONSTRAINT "store_product_snapshot_store_product_id_fkey" FOREIGN KEY ("store_product_id") REFERENCES "store_product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_product_snapshot" ADD CONSTRAINT "store_product_snapshot_sync_run_id_fkey" FOREIGN KEY ("sync_run_id") REFERENCES "store_sync_run"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_daily_stat" ADD CONSTRAINT "market_daily_stat_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_daily_stat" ADD CONSTRAINT "market_daily_stat_market_id_fkey" FOREIGN KEY ("market_id") REFERENCES "market"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_daily_stat" ADD CONSTRAINT "market_daily_stat_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_daily_stat" ADD CONSTRAINT "market_daily_stat_master_product_id_fkey" FOREIGN KEY ("master_product_id") REFERENCES "master_product"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_daily_stat" ADD CONSTRAINT "market_daily_stat_competitor_id_fkey" FOREIGN KEY ("competitor_id") REFERENCES "competitor"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_report" ADD CONSTRAINT "market_report_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_report" ADD CONSTRAINT "market_report_market_id_fkey" FOREIGN KEY ("market_id") REFERENCES "market"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "market_report" ADD CONSTRAINT "market_report_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
