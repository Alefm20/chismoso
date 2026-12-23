-- Row Level Security por empresa, tablas solo-añadir e índices únicos parciales.
-- Prisma no modela nada de esto. Toda tabla nueva con tenant_id necesita aquí su
-- política (lo vigila test/db/catalog.e2e-spec.ts).

-- ---------------------------------------------------------------------
-- 1. Una política por tabla con tenant_id. Sin app.tenant_id: 0 filas.
--    FORCE: también se aplica al dueño de las tablas (no a un superusuario).
-- ---------------------------------------------------------------------
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'audit_event', 'background_task', 'action_proposal', 'assistant_session',
    'assistant_attachment', 'assistant_message', 'knowledge_node', 'knowledge_edge',
    'knowledge_event', 'agent_goal', 'agent_run', 'agent_run_step', 'agent_plan',
    'agent_plan_step', 'agent_plan_step_action', 'system_settings', 'notification', 'membership',
    'invitation', 'tenant_product', 'tenant_rate_usage', 'competitor', 'competitor_contact',
    'source_channel', 'strategy', 'recipe_test', 'scrape_run', 'raw_item', 'offer',
    'offer_price_history', 'cleaning_rule', 'classification_label', 'offer_product_match',
    'store_connection', 'store_sync_run', 'store_product', 'store_product_snapshot',
    'market_daily_stat', 'market_report'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$
      CREATE POLICY tenant_isolation ON public.%I
        USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
        WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    $p$, t);
  END LOOP;
END
$$;

-- tenant: solo la propia.
ALTER TABLE "tenant" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON "tenant"
  USING (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);

-- role: tenant_id nulo = plantilla global; todos la leen, nadie la cambia.
ALTER TABLE "role" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "role"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
CREATE POLICY template_read ON "role" FOR SELECT USING (tenant_id IS NULL);

-- role_permission: la empresa es la de su rol.
ALTER TABLE "role_permission" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "role_permission" FORCE ROW LEVEL SECURITY;
CREATE POLICY role_permission_read ON "role_permission" FOR SELECT USING (
  EXISTS (SELECT 1 FROM "role" r WHERE r.id = role_id
           AND (r.tenant_id IS NULL OR r.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)));
CREATE POLICY role_permission_write ON "role_permission"
  USING (EXISTS (SELECT 1 FROM "role" r WHERE r.id = role_id
                  AND r.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid))
  WITH CHECK (EXISTS (SELECT 1 FROM "role" r WHERE r.id = role_id
                  AND r.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid));

-- ---------------------------------------------------------------------
-- 2. Solo-añadir: ni UPDATE ni DELETE ni TRUNCATE, tampoco para el dueño.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.forbid_append_only_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'La tabla % es append-only: % no permitido', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END
$$;

CREATE TRIGGER audit_event_append_only BEFORE UPDATE OR DELETE ON "audit_event"
  FOR EACH ROW EXECUTE FUNCTION public.forbid_append_only_change();
CREATE TRIGGER audit_event_no_truncate BEFORE TRUNCATE ON "audit_event"
  FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_append_only_change();
CREATE TRIGGER offer_price_history_append_only BEFORE UPDATE OR DELETE ON "offer_price_history"
  FOR EACH ROW EXECUTE FUNCTION public.forbid_append_only_change();
CREATE TRIGGER offer_price_history_no_truncate BEFORE TRUNCATE ON "offer_price_history"
  FOR EACH STATEMENT EXECUTE FUNCTION public.forbid_append_only_change();

-- ---------------------------------------------------------------------
-- 3. Índices únicos parciales y por expresión.
-- ---------------------------------------------------------------------
-- Solo una receta activa por canal.
CREATE UNIQUE INDEX "strategy_channel_id_active_key" ON "strategy" ("channel_id") WHERE "is_active";
-- Sin dos lecturas simultáneas del mismo canal ni de la misma tienda.
CREATE UNIQUE INDEX "scrape_run_channel_id_running_key" ON "scrape_run" ("channel_id") WHERE "status" = 'EN_CURSO';
CREATE UNIQUE INDEX "store_sync_run_connection_id_running_key" ON "store_sync_run" ("connection_id") WHERE "status" = 'EN_CURSO';
-- Clave única de los roles plantilla (el único de Prisma no cubre NULL).
CREATE UNIQUE INDEX "role_template_key_key" ON "role" ("key") WHERE "tenant_id" IS NULL;
-- Correo único sin distinguir mayúsculas; lo usa auth_user_by_email.
CREATE UNIQUE INDEX "user_email_lower_key" ON "user" (lower("email"));
