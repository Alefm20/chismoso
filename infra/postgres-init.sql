-- Solo se ejecuta la primera vez, con el volumen de datos vacío y como dueño.
-- Los roles chismoso_*, sus permisos y las tablas los crean las migraciones de
-- app/api; la contraseña de chismoso_api la pone el servicio rol-api.
--
-- Aquí, lo que las migraciones no tocan: PostgreSQL deja entrar a cualquier rol
-- en las bases de mantenimiento.
REVOKE CONNECT ON DATABASE postgres, template1 FROM PUBLIC;
