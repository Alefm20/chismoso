import type { ToolDef } from './tool-def.js';

// Tools de usuarios, roles y auditoría: solo leen.
export const IAM_TOOLS: readonly ToolDef[] = [
  { id: 'list_users', risk: 'read', summary: 'lista las personas de la empresa con su rol y su estado, y las invitaciones pendientes', acceptance: false, permission: 'usuarios.ver' },
  { id: 'search_audit', risk: 'read', summary: 'busca en la auditoría quién hizo qué y cuándo (da el userId; el nombre sale de list_users)', acceptance: false, permission: 'auditoria.ver' },
];
