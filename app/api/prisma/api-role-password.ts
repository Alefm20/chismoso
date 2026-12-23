import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';

/** Lo que se usa de un cliente `pg`. */
interface SqlClient {
  query(sql: string): Promise<unknown>;
  escapeLiteral(value: string): string;
  escapeIdentifier(value: string): string;
}

/** Verificador SCRAM-SHA-256 (RFC 5803) como lo guarda Postgres en pg_authid. */
export function scramVerifier(password: string, salt: Buffer = randomBytes(16), iterations = 4096): string {
  // Fuera de ASCII, Postgres y cada cliente normalizan la contraseña (SASLprep).
  if (!/^[\x20-\x7e]+$/.test(password)) throw new Error('La contraseña del rol solo admite caracteres ASCII visibles');
  const salted = pbkdf2Sync(password, salt, iterations, 32, 'sha256');
  const key = (label: string) => createHmac('sha256', salted).update(label).digest();
  const storedKey = createHash('sha256').update(key('Client Key')).digest('base64');
  return `SCRAM-SHA-256$${iterations}:${salt.toString('base64')}$${storedKey}:${key('Server Key').toString('base64')}`;
}

/**
 * Pone la contraseña de un rol enviando solo el verificador: si el ALTER ROLE
 * falla, Postgres escribe la sentencia entera en su registro.
 */
export async function setRolePassword(db: SqlClient, role: string, password: string): Promise<void> {
  await db.query(`ALTER ROLE ${db.escapeIdentifier(role)} PASSWORD ${db.escapeLiteral(scramVerifier(password))}`);
}
