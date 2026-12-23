-- Lo que necesitan los encargos siguientes, que no crean migraciones (RULE-027).

-- Tipos de agente programado y de aviso.
ALTER TYPE "AgentGoalKind" ADD VALUE 'VIGILAR_PRECIOS';
ALTER TYPE "AgentGoalKind" ADD VALUE 'INFORME_SEMANAL';
ALTER TYPE "AgentGoalKind" ADD VALUE 'REPARAR_CANALES';
ALTER TYPE "NotificationKind" ADD VALUE 'CHANNEL_BROKEN';
ALTER TYPE "NotificationKind" ADD VALUE 'RECIPE_PENDING';
ALTER TYPE "NotificationKind" ADD VALUE 'PRICE_CHANGED';

-- Cerebro: la clave solo es única dentro de cada empresa. La que la sustituye,
-- (tenant_id, type, key), existe desde *_esquema_mercado.
DROP INDEX "knowledge_node_type_key_key";

-- Canal → competencia. La empresa va en la clave: las claves ajenas se saltan RLS
-- y sin ella se podría enlazar la competencia de otra. source_channel y competitor
-- ya tienen su política y sus permisos; valen también para la columna nueva.
ALTER TABLE "source_channel" ADD COLUMN "competitor_id" UUID;
CREATE UNIQUE INDEX "competitor_tenant_id_id_key" ON "competitor"("tenant_id", "id");
CREATE INDEX "source_channel_tenant_id_competitor_id_idx" ON "source_channel"("tenant_id", "competitor_id");
ALTER TABLE "source_channel" ADD CONSTRAINT "source_channel_tenant_id_competitor_id_fkey"
  FOREIGN KEY ("tenant_id", "competitor_id") REFERENCES "competitor"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
