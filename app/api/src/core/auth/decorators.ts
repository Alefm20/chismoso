// Declaración de acceso de cada ruta. Sin ninguna de estas, la ruta responde 403:
// - @Public() (public.decorator.ts): sin sesión.
// - @SessionOnly(): sesión válida, sin permiso concreto (GET /me).
// - @RequirePermission('recurso.acción'): sesión, empresa activa y permiso.
// @WebOnly() se suma a cualquiera de ellas y rechaza la clave del plugin.
// Quedan escritas en OpenAPI (security y x-permission) para el test que recorre
// todas las rutas.
import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiExtension, ApiHeader, ApiSecurity } from '@nestjs/swagger';
import type { PermissionKey } from './permission-registry.js';

export const REQUIRED_PERMISSION = 'requiredPermission';
export const SESSION_ONLY = 'sessionOnly';
export const WEB_ONLY = 'webOnly';
export const SESSION_SECURITY = 'session';
export const TENANT_HEADER = 'x-tenant-id';

const TenantHeader = () =>
  ApiHeader({ name: 'X-Tenant-Id', required: false, description: 'Empresa activa (uuid). Solo hace falta si la persona pertenece a varias' });

export const RequirePermission = (permission: PermissionKey) =>
  applyDecorators(
    SetMetadata(REQUIRED_PERMISSION, permission),
    ApiSecurity(SESSION_SECURITY),
    ApiExtension('x-permission', permission),
    TenantHeader(),
  );

export const SessionOnly = () => applyDecorators(SetMetadata(SESSION_ONLY, true), ApiSecurity(SESSION_SECURITY), TenantHeader());

/** La ruta admite, además, el token del asistente que solo sirve para contar búsquedas. */
export const ACCEPTS_SEARCH_TOKEN = 'acceptsSearchToken';
export const AcceptsSearchToken = () => SetMetadata(ACCEPTS_SEARCH_TOKEN, true);

export const WebOnly = () => SetMetadata(WEB_ONLY, true);
