-- Columnas y reglas que necesitan los encargos S5 a S14, que no crean migraciones
-- (RULE-027). Se aplica sobre bases con filas: toda columna nueva admite nulo o
-- lleva valor por defecto. Si una fila ya incumple una regla de la parte 3, la
-- migración falla entera y no cambia nada: no decide qué fila sobra.

-- ---------------------------------------------------------------------
-- 1. Columnas, tabla de lecturas de avisos, índices y claves ajenas.
--    user.last_login_at se retira: ningún encargo la usa.
-- ---------------------------------------------------------------------
ALTER TYPE "NotificationKind" ADD VALUE 'PASSWORD_RESET_REQUESTED';

ALTER TABLE "agent_goal" ADD COLUMN     "budget" JSONB,
ADD COLUMN     "params" JSONB,
ADD COLUMN     "paused_reason" TEXT,
ADD COLUMN     "schedule" JSONB;

ALTER TABLE "agent_plan" ADD COLUMN     "entity_id" TEXT,
ADD COLUMN     "entity_type" TEXT;

ALTER TABLE "market_daily_stat" ADD COLUMN     "max_unit_usd" DECIMAL(18,6),
ADD COLUMN     "median_unit_usd" DECIMAL(18,6),
ADD COLUMN     "min_unit_usd" DECIMAL(18,6);

ALTER TABLE "notification" ADD COLUMN     "count" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "last_at" TIMESTAMP(3);

ALTER TABLE "offer" ADD COLUMN     "absent_days" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "brand" TEXT,
ADD COLUMN     "category_id" UUID,
ADD COLUMN     "last_absent_on" DATE,
ADD COLUMN     "seen_urls" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "sku" TEXT;

ALTER TABLE "offer_price_history" ADD COLUMN     "rate_date" DATE,
ADD COLUMN     "rate_series" TEXT;

ALTER TABLE "offer_product_match" ADD COLUMN     "decided_at" TIMESTAMP(3),
ADD COLUMN     "decided_by" UUID;

ALTER TABLE "recipe_test" ADD COLUMN     "passed" BOOLEAN,
ADD COLUMN     "recipe_hash" CHAR(64);

ALTER TABLE "scrape_run" ADD COLUMN     "items_without_price" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "scheduled_for" DATE,
ADD COLUMN     "stats" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "user_id" UUID;

ALTER TABLE "store_product" ADD COLUMN     "parent_external_id" TEXT;

ALTER TABLE "store_product_snapshot" ADD COLUMN     "price_usd" DECIMAL(18,4),
ADD COLUMN     "rate" DECIMAL(18,4),
ADD COLUMN     "sale_price_usd" DECIMAL(18,4);

ALTER TABLE "user" DROP COLUMN "last_login_at";

CREATE TABLE "notification_read" (
    "notification_id" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "tenant_id" UUID NOT NULL,
    "read_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_read_pkey" PRIMARY KEY ("notification_id","user_id")
);
CREATE INDEX "notification_read_tenant_id_user_id_idx" ON "notification_read"("tenant_id", "user_id");
CREATE INDEX "offer_tenant_id_category_id_idx" ON "offer"("tenant_id", "category_id");
CREATE INDEX "offer_tenant_id_competitor_id_idx" ON "offer"("tenant_id", "competitor_id");
CREATE INDEX "offer_price_history_tenant_id_date_idx" ON "offer_price_history"("tenant_id", "date");
CREATE INDEX "offer_price_history_run_id_idx" ON "offer_price_history"("run_id");
CREATE INDEX "offer_product_match_master_product_id_status_idx" ON "offer_product_match"("master_product_id", "status");
CREATE INDEX "raw_item_offer_id_idx" ON "raw_item"("offer_id");
ALTER TABLE "notification_read" ADD CONSTRAINT "notification_read_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_read" ADD CONSTRAINT "notification_read_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "notification_read" ADD CONSTRAINT "notification_read_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenant"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "scrape_run" ADD CONSTRAINT "scrape_run_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "offer" ADD CONSTRAINT "offer_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "category"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ---------------------------------------------------------------------
-- 2. Lecturas de avisos: de la propia empresa. Se marcan, no se desmarcan; al
--    borrar el aviso se van con él.
-- ---------------------------------------------------------------------
ALTER TABLE "notification_read" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_read" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "notification_read"
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT ON "notification_read" TO chismoso_app;

-- ---------------------------------------------------------------------
-- 3. Reglas.
-- ---------------------------------------------------------------------
-- Una sola empresa principal; el slug de una empresa no lo cambia la app.
CREATE UNIQUE INDEX "tenant_is_principal_key" ON "tenant" ("is_principal") WHERE "is_principal";
REVOKE UPDATE ("slug") ON "tenant" FROM chismoso_app;
-- Un plan abierto por skill y entidad.
CREATE UNIQUE INDEX "agent_plan_open_entity_key" ON "agent_plan" ("tenant_id", "skill", "entity_type", "entity_id")
  WHERE "entity_id" IS NOT NULL AND "status" IN ('PROPOSED', 'APPROVED', 'RUNNING', 'NEEDS_ATTENTION');
-- Una lectura programada por canal y día.
CREATE UNIQUE INDEX "scrape_run_channel_id_scheduled_for_key" ON "scrape_run" ("channel_id", "scheduled_for")
  WHERE "scheduled_for" IS NOT NULL;
-- Un emparejamiento confirmado por oferta.
CREATE UNIQUE INDEX "offer_product_match_offer_id_confirmed_key" ON "offer_product_match" ("offer_id")
  WHERE "status" = 'CONFIRMADO';
-- Receta activa solo si la aprobó una persona (RULE-019).
ALTER TABLE "strategy" ADD CONSTRAINT "strategy_active_approved_check"
  CHECK (NOT "is_active" OR ("status" = 'APROBADA' AND "approved_by" IS NOT NULL AND "approved_at" IS NOT NULL));
ALTER TABLE "exchange_rate" ADD CONSTRAINT "exchange_rate_rate_positive_check" CHECK ("rate" > 0);

-- ---------------------------------------------------------------------
-- 4. Fechas en UTC: created_at tomaba la hora local de la sesión en estas altas.
--    CREATE OR REPLACE conserva dueño y permisos; search_path se repite.
-- ---------------------------------------------------------------------
-- Ingenius la creó *_esquema_mercado con la zona de esta misma conexión.
UPDATE "tenant" SET "created_at" = "created_at"::timestamptz AT TIME ZONE 'UTC'
 WHERE "is_principal" AND "slug" = 'ingenius';

CREATE OR REPLACE FUNCTION public.auth_accept_invitation(token_hash text, name text, password_hash text)
RETURNS TABLE (user_id uuid, tenant_id uuid, membership_id uuid, role_id uuid, user_created boolean)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
#variable_conflict use_column
DECLARE
  inv public.invitation%ROWTYPE;
  u_id uuid;
  u_status public."UserStatus";
  created boolean := false;
  m_id uuid;
BEGIN
  SELECT * INTO inv FROM public.invitation i
   WHERE i.token_hash = auth_accept_invitation.token_hash FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'invitation_invalid'; END IF;
  IF inv.accepted_at IS NOT NULL OR inv.revoked_at IS NOT NULL THEN RAISE EXCEPTION 'invitation_used'; END IF;
  IF inv.expires_at <= timezone('UTC', now()) THEN RAISE EXCEPTION 'invitation_expired'; END IF;

  SELECT u.id, u.status INTO u_id, u_status FROM public."user" u
   WHERE lower(u.email) = lower(inv.email) AND u.archived_at IS NULL;
  IF u_id IS NULL THEN
    IF auth_accept_invitation.password_hash IS NULL OR auth_accept_invitation.password_hash = '' THEN
      RAISE EXCEPTION 'password_required';
    END IF;
    INSERT INTO public."user" (id, email, name, password_hash, status, created_at, updated_at)
    VALUES (gen_random_uuid(), lower(inv.email), NULLIF(auth_accept_invitation.name, ''),
            auth_accept_invitation.password_hash, 'ACTIVO', timezone('UTC', now()), timezone('UTC', now()))
    RETURNING id INTO u_id;
    created := true;
  ELSIF u_status <> 'ACTIVO' THEN
    RAISE EXCEPTION 'user_disabled';
  END IF;

  INSERT INTO public.membership (id, tenant_id, user_id, role_id, status, created_at, updated_at)
  VALUES (gen_random_uuid(), inv.tenant_id, u_id, inv.role_id, 'ACTIVO', timezone('UTC', now()), timezone('UTC', now()))
  ON CONFLICT (user_id, tenant_id) DO UPDATE
    SET role_id = EXCLUDED.role_id, status = 'ACTIVO', archived_at = NULL, updated_at = EXCLUDED.updated_at
  RETURNING id INTO m_id;

  UPDATE public.invitation SET accepted_at = timezone('UTC', now()), updated_at = timezone('UTC', now())
   WHERE id = inv.id;

  RETURN QUERY SELECT u_id, inv.tenant_id, m_id, inv.role_id, created;
END
$$;

CREATE OR REPLACE FUNCTION public.auth_create_password_reset(email text, token_hash text)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  u_id uuid;
BEGIN
  SELECT u.id INTO u_id FROM public."user" u
   WHERE lower(u.email) = lower(auth_create_password_reset.email)
     AND u.archived_at IS NULL AND u.status = 'ACTIVO';
  IF u_id IS NULL THEN RETURN NULL; END IF;
  UPDATE public.password_reset_token SET used_at = timezone('UTC', now())
   WHERE user_id = u_id AND used_at IS NULL;
  INSERT INTO public.password_reset_token (id, user_id, token_hash, expires_at, created_at)
  VALUES (gen_random_uuid(), u_id, auth_create_password_reset.token_hash,
          timezone('UTC', now()) + interval '1 hour', timezone('UTC', now()));
  RETURN u_id;
END
$$;
