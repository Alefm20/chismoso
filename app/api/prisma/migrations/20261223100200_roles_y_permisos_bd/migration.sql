-- Roles de base, permisos por tabla y funciones de acceso.
--
--   dueño                  migraciones y semilla. Debe ser superusuario o tener
--                          BYPASSRLS: las funciones de abajo se ejecutan como él.
--   chismoso_app           sin LOGIN ni BYPASSRLS; aquí van los permisos.
--   chismoso_api           LOGIN; con él deben conectarse la API y el worker. Se
--                          crea sin contraseña: se fija al desplegar.
--   chismoso_global_admin  sin LOGIN; el único que escribe catálogo maestro y tasas.
--
-- Los roles son de todo el servidor: se crean solo si faltan y no se altera
-- ninguno de los existentes.

-- ---------------------------------------------------------------------
-- 1. Roles
-- ---------------------------------------------------------------------
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('chismoso_app', 'NOLOGIN NOINHERIT'),
    ('chismoso_api', 'LOGIN INHERIT'),
    ('chismoso_global_admin', 'NOLOGIN NOINHERIT')) AS v(name, options)
  LOOP
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r.name) THEN
        EXECUTE format('CREATE ROLE %I %s NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE', r.name, r.options);
      END IF;
    EXCEPTION WHEN duplicate_object OR unique_violation THEN
      NULL; -- otra base del mismo servidor lo creó a la vez
    END;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r.name AND (rolsuper OR rolbypassrls)) THEN
      RAISE EXCEPTION 'El rol % ya existe y se salta RLS: corrígelo antes de migrar', r.name;
    END IF;
  END LOOP;
END
$$;

GRANT chismoso_app TO chismoso_api;
-- Miembro sin heredar: escribe datos globales solo tras un SET LOCAL ROLE.
GRANT chismoso_global_admin TO chismoso_api WITH INHERIT FALSE, SET TRUE;
DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO chismoso_api', current_database());
END
$$;

-- pg-boss trabaja en un esquema propio de chismoso_api, que no puede crear otros.
-- Si ya existía (lo creó el dueño), pasa a ser suyo con todo su contenido.
DO $$
DECLARE
  r record;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'pgboss') THEN
    EXECUTE 'ALTER SCHEMA pgboss OWNER TO chismoso_api';
    FOR r IN
      SELECT c.relname, c.relkind FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'pgboss' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
         -- Las secuencias ligadas a una tabla cambian con ella.
         AND NOT (c.relkind = 'S' AND EXISTS (
           SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype IN ('a', 'i')))
    LOOP
      EXECUTE format('ALTER %s pgboss.%I OWNER TO chismoso_api',
        CASE r.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW' WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END,
        r.relname);
    END LOOP;
    FOR r IN
      SELECT p.oid::regprocedure AS sig, p.prokind FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'pgboss'
    LOOP
      EXECUTE format('ALTER %s %s OWNER TO chismoso_api',
        CASE r.prokind WHEN 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END, r.sig);
    END LOOP;
    FOR r IN
      SELECT t.typname FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
       WHERE n.nspname = 'pgboss' AND t.typtype IN ('e', 'd') 
    LOOP
      EXECUTE format('ALTER TYPE pgboss.%I OWNER TO chismoso_api', r.typname);
    END LOOP;
  END IF;
END
$$;
CREATE SCHEMA IF NOT EXISTS pgboss AUTHORIZATION chismoso_api;

-- ---------------------------------------------------------------------
-- 2. Permisos mínimos por tabla. Sin permiso: user, account, session,
--    verification_token y password_reset_token (solo por las funciones).
-- ---------------------------------------------------------------------
GRANT USAGE ON SCHEMA public TO chismoso_app, chismoso_global_admin;

-- Tablas de negocio, limitadas por RLS.
GRANT SELECT, INSERT, UPDATE, DELETE ON
  "background_task", "action_proposal", "assistant_session", "assistant_attachment",
  "assistant_message", "knowledge_node", "knowledge_edge", "knowledge_event", "agent_goal",
  "agent_run", "agent_run_step", "agent_plan", "agent_plan_step", "agent_plan_step_action",
  "system_settings", "notification", "membership", "tenant_product", "tenant_rate_usage",
  "competitor", "competitor_contact", "source_channel", "strategy", "recipe_test", "scrape_run",
  "raw_item", "offer", "cleaning_rule", "classification_label", "offer_product_match",
  "store_connection", "store_sync_run", "store_product", "store_product_snapshot",
  "market_daily_stat", "market_report", "role"
  TO chismoso_app;
GRANT SELECT, INSERT, DELETE ON "role_permission" TO chismoso_app;
GRANT SELECT, INSERT, UPDATE ON "invitation" TO chismoso_app;
-- Solo-añadir (además del trigger).
GRANT SELECT, INSERT ON "audit_event", "offer_price_history" TO chismoso_app;
-- La propia empresa: sin tocar is_principal ni status.
GRANT SELECT, UPDATE ("name", "slug", "base_currency", "timezone", "country", "settings", "updated_at") ON "tenant" TO chismoso_app;

-- Globales: la app solo lee.
GRANT SELECT ON "market", "category", "master_product", "permission", "exchange_rate_series", "exchange_rate" TO chismoso_app;
GRANT SELECT, INSERT, UPDATE ON "market", "category", "master_product", "exchange_rate" TO chismoso_global_admin;
GRANT SELECT ON "exchange_rate_series" TO chismoso_global_admin;

-- ---------------------------------------------------------------------
-- 3. Datos globales: solo los escribe la empresa principal.
-- ---------------------------------------------------------------------
CREATE FUNCTION public.app_current_tenant_is_principal()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT COALESCE((
    SELECT t.is_principal FROM public.tenant t
     WHERE t.id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
       AND t.archived_at IS NULL
  ), false)
$$;
REVOKE ALL ON FUNCTION public.app_current_tenant_is_principal() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_current_tenant_is_principal() TO chismoso_global_admin;

CREATE FUNCTION public.catalog_master_write_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF current_user = 'chismoso_global_admin' AND NOT public.app_current_tenant_is_principal() THEN
    RAISE EXCEPTION 'Solo el tenant principal edita datos globales (%)', TG_TABLE_NAME
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION public.catalog_master_write_guard() FROM PUBLIC;

CREATE TRIGGER market_principal_only BEFORE INSERT OR UPDATE ON "market"
  FOR EACH ROW EXECUTE FUNCTION public.catalog_master_write_guard();
CREATE TRIGGER category_principal_only BEFORE INSERT OR UPDATE ON "category"
  FOR EACH ROW EXECUTE FUNCTION public.catalog_master_write_guard();
CREATE TRIGGER master_product_principal_only BEFORE INSERT OR UPDATE ON "master_product"
  FOR EACH ROW EXECUTE FUNCTION public.catalog_master_write_guard();
CREATE TRIGGER exchange_rate_principal_only BEFORE INSERT OR UPDATE ON "exchange_rate"
  FOR EACH ROW EXECUTE FUNCTION public.catalog_master_write_guard();

-- ---------------------------------------------------------------------
-- 4. Búsqueda de catálogo por marca, modelo, alias, SKU y nombre (trigramas).
-- ---------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE FUNCTION public.catalog_search_text(brand text, model text, aliases text[])
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE SET search_path = '' AS $$
  SELECT lower(brand || ' ' || model || ' ' || array_to_string(COALESCE(aliases, ARRAY[]::text[]), ' '))
$$;
GRANT EXECUTE ON FUNCTION public.catalog_search_text(text, text, text[]) TO chismoso_app, chismoso_global_admin;

CREATE INDEX "master_product_search_trgm_idx" ON "master_product"
  USING gin (public.catalog_search_text("brand", "model", "aliases") gin_trgm_ops);
CREATE INDEX "tenant_product_name_trgm_idx" ON "tenant_product" USING gin ("name" gin_trgm_ops);
CREATE INDEX "tenant_product_sku_trgm_idx" ON "tenant_product" USING gin ("sku" gin_trgm_ops);

-- ---------------------------------------------------------------------
-- 5. Funciones de acceso: SECURITY DEFINER, search_path vacío, solo las ejecuta
--    chismoso_app y devuelven lo imprescindible. Fechas en UTC sin zona.
-- ---------------------------------------------------------------------
-- Inicio de sesión.
CREATE FUNCTION public.auth_user_by_email(email text)
RETURNS TABLE (id uuid, password_hash text, status public."UserStatus", session_version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id, u.password_hash, u.status, u.session_version
    FROM public."user" u
   WHERE lower(u.email) = lower(auth_user_by_email.email) AND u.archived_at IS NULL
$$;

CREATE FUNCTION public.auth_memberships_for_user(user_id uuid)
RETURNS TABLE (tenant_id uuid, role_id uuid, status public."MembershipStatus")
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT m.tenant_id, m.role_id, m.status
    FROM public.membership m
   WHERE m.user_id = auth_memberships_for_user.user_id AND m.archived_at IS NULL
$$;

-- Perfil mínimo de una persona y sus empresas activas con su rol.
CREATE FUNCTION public.auth_user_profile(user_id uuid)
RETURNS TABLE (id uuid, email text, name text, status public."UserStatus", session_version integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id, u.email, u.name, u.status, u.session_version
    FROM public."user" u
   WHERE u.id = auth_user_profile.user_id AND u.archived_at IS NULL
$$;

CREATE FUNCTION public.auth_user_tenants(user_id uuid)
RETURNS TABLE (tenant_id uuid, tenant_name text, tenant_slug text, role_id uuid, role_key text, role_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.id, t.name, t.slug, r.id, r.key, r.name
    FROM public.membership m
    JOIN public.tenant t ON t.id = m.tenant_id
    JOIN public.role r ON r.id = m.role_id
   WHERE m.user_id = auth_user_tenants.user_id
     AND m.status = 'ACTIVO' AND m.archived_at IS NULL
     AND t.status = 'ACTIVO' AND t.archived_at IS NULL
   ORDER BY t.is_principal DESC, t.name
$$;

-- Personas de la empresa de la transacción; sin ella, ninguna.
CREATE FUNCTION public.app_tenant_member_users()
RETURNS TABLE (id uuid, email text, name text, status public."UserStatus")
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id, u.email, u.name, u.status
    FROM public."user" u
    JOIN public.membership m ON m.user_id = u.id
   WHERE m.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
     AND m.archived_at IS NULL
$$;

-- Vista previa de una invitación por el hash de su token.
CREATE FUNCTION public.auth_invitation_preview(token_hash text)
RETURNS TABLE (email text, tenant_name text, role_name text, expired boolean, used boolean, user_exists boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT i.email, t.name, r.name,
         i.expires_at <= timezone('UTC', now()),
         i.accepted_at IS NOT NULL OR i.revoked_at IS NOT NULL,
         EXISTS (SELECT 1 FROM public."user" u WHERE lower(u.email) = lower(i.email) AND u.archived_at IS NULL)
    FROM public.invitation i
    JOIN public.tenant t ON t.id = i.tenant_id
    JOIN public.role r ON r.id = i.role_id
   WHERE i.token_hash = auth_invitation_preview.token_hash
$$;

-- Aceptar una invitación: un solo uso, sin caducar. Errores (P0001):
-- invitation_invalid, invitation_expired, invitation_used, password_required,
-- user_disabled.
CREATE FUNCTION public.auth_accept_invitation(token_hash text, name text, password_hash text)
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
    INSERT INTO public."user" (id, email, name, password_hash, status, updated_at)
    VALUES (gen_random_uuid(), lower(inv.email), NULLIF(auth_accept_invitation.name, ''),
            auth_accept_invitation.password_hash, 'ACTIVO', timezone('UTC', now()))
    RETURNING id INTO u_id;
    created := true;
  ELSIF u_status <> 'ACTIVO' THEN
    RAISE EXCEPTION 'user_disabled';
  END IF;

  INSERT INTO public.membership (id, tenant_id, user_id, role_id, status, updated_at)
  VALUES (gen_random_uuid(), inv.tenant_id, u_id, inv.role_id, 'ACTIVO', timezone('UTC', now()))
  ON CONFLICT (user_id, tenant_id) DO UPDATE
    SET role_id = EXCLUDED.role_id, status = 'ACTIVO', archived_at = NULL, updated_at = EXCLUDED.updated_at
  RETURNING id INTO m_id;

  UPDATE public.invitation SET accepted_at = timezone('UTC', now()), updated_at = timezone('UTC', now())
   WHERE id = inv.id;

  RETURN QUERY SELECT u_id, inv.tenant_id, m_id, inv.role_id, created;
END
$$;

-- Pedir un cambio de contraseña (1 h, anula los anteriores). NULL si no procede.
CREATE FUNCTION public.auth_create_password_reset(email text, token_hash text)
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
  INSERT INTO public.password_reset_token (id, user_id, token_hash, expires_at)
  VALUES (gen_random_uuid(), u_id, auth_create_password_reset.token_hash,
          timezone('UTC', now()) + interval '1 hour');
  RETURN u_id;
END
$$;

-- Consumirlo: un solo uso; cambia la contraseña y cierra las sesiones abiertas.
CREATE FUNCTION public.auth_consume_password_reset(token_hash text, password_hash text)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  u_id uuid;
BEGIN
  UPDATE public.password_reset_token t SET used_at = timezone('UTC', now())
   WHERE t.token_hash = auth_consume_password_reset.token_hash
     AND t.used_at IS NULL AND t.expires_at > timezone('UTC', now())
  RETURNING t.user_id INTO u_id;
  IF u_id IS NULL THEN RETURN NULL; END IF;
  UPDATE public."user" SET password_hash = auth_consume_password_reset.password_hash,
         session_version = session_version + 1,
         updated_at = timezone('UTC', now())
   WHERE id = u_id AND status = 'ACTIVO' AND archived_at IS NULL;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN u_id;
END
$$;

-- Cerrar sesión: sube la versión y dejan de valer los tokens ya emitidos.
CREATE FUNCTION public.auth_revoke_sessions(user_id uuid)
RETURNS integer
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public."user" u SET session_version = u.session_version + 1, updated_at = timezone('UTC', now())
   WHERE u.id = auth_revoke_sessions.user_id
  RETURNING u.session_version
$$;

-- Empresas activas, para que los trabajadores abran TenantDb.run una a una: con
-- RLS y sin empresa no verían ninguna.
CREATE FUNCTION public.app_active_tenant_ids()
RETURNS TABLE (id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.id FROM public.tenant t WHERE t.status = 'ACTIVO' AND t.archived_at IS NULL ORDER BY t.created_at, t.id
$$;

DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.auth_user_by_email(text)',
    'public.auth_memberships_for_user(uuid)',
    'public.auth_user_profile(uuid)',
    'public.auth_user_tenants(uuid)',
    'public.app_tenant_member_users()',
    'public.auth_invitation_preview(text)',
    'public.auth_accept_invitation(text, text, text)',
    'public.auth_create_password_reset(text, text)',
    'public.auth_consume_password_reset(text, text)',
    'public.auth_revoke_sessions(uuid)',
    'public.app_active_tenant_ids()'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO chismoso_app', f);
  END LOOP;
END
$$;
