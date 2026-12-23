// Escritura de datos globales (catálogo maestro, tasas): el
// servicio comprueba ANTES que la empresa activa es la principal; luego la
// transacción pasa al rol chismoso_global_admin (el único con INSERT/UPDATE
// en esas tablas; un trigger repite la comprobación en la base) y al terminar
// vuelve al rol de la app, con el que se escribe la auditoría.
import { APP_DB_ROLE, type TenantTx } from '../prisma/prisma.service.js';

export const GLOBAL_ADMIN_ROLE = 'chismoso_global_admin';

export async function asGlobalAdmin<T>(tx: TenantTx, fn: (tx: TenantTx) => Promise<T>): Promise<T> {
  await tx.$executeRawUnsafe(`SET LOCAL ROLE ${GLOBAL_ADMIN_ROLE}`);
  const result = await fn(tx);
  // Si fn falla, la transacción se deshace entera: solo hace falta volver aquí.
  await tx.$executeRawUnsafe(`SET LOCAL ROLE ${APP_DB_ROLE}`);
  return result;
}
