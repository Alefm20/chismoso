import { execFileSync } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"

// Datos del asistente puestos directamente en la base de pruebas: así no hace falta el modelo.
// E2E_DATABASE_URL: la misma base que usa la API de las pruebas.

function sql(text: string): string {
  const url = process.env.E2E_DATABASE_URL
  if (!url) throw new Error("Falta E2E_DATABASE_URL, la base de pruebas que usa la API")
  const { pathname, searchParams } = new URL(url)
  if (!/^\/chismoso_test/.test(pathname)) throw new Error("E2E_DATABASE_URL tiene que ser una base chismoso_test…")
  searchParams.delete("schema")
  return execFileSync("psql", [url.split("?")[0], "-qAtX", "-v", "ON_ERROR_STOP=1", "-c", text], { encoding: "utf8" }).trim()
}
const q = (v: string) => `'${v.replaceAll("'", "''")}'`
const NOW = "(now() at time zone 'utc')"

type Person = { email: string }
const user = (p: Person) => `(SELECT id FROM "user" WHERE email = ${q(p.email.toLowerCase())})`
const tenant = "(SELECT id FROM tenant WHERE slug = 'ingenius')"

/** Una conversación de esa persona en la que el asistente propuso cancelar un plan suyo. */
export function proposalInChat(who: Person, title: string, { expiresIn = 24 * 3600 }: { expiresIn?: number } = {}) {
  const [plan, session, proposal] = [randomUUID(), randomUUID(), randomUUID()]
  const summary = `Cancelar el plan «${title}»: 0 pasos en marcha`
  const hash = createHash("sha256").update(`{"params":{"planId":"${plan}"},"tool":"cancel_plan"}`).digest("hex")
  const block = { kind: "proposal", data: { id: proposal, tool: "cancel_plan", summary, risk: "write", status: "PENDING", expiresAt: null, error: null } }
  sql(`BEGIN;
    INSERT INTO agent_plan (id, title, skill, scope, origin, questions, contemplates, limits, budget, hash, "expiresAt", "updatedAt", tenant_id, user_id)
      VALUES ('${plan}', ${q(title)}, 'comparar-precios', 'agent', 'CHAT', '[]', '{}', '{}', '{"maxClaudeCalls":1,"maxTurnsPerStep":1,"maxMinutes":1}', '${"a".repeat(64)}', ${NOW} + interval '1 day', ${NOW}, ${tenant}, ${user(who)});
    INSERT INTO assistant_session (id, title, context, "updatedAt", tenant_id, user_id)
      VALUES ('${session}', ${q(`Charla privada de ${title}`)}, '{}', ${NOW}, ${tenant}, ${user(who)});
    INSERT INTO action_proposal (id, "sessionId", tool, params, summary, risk, hash, "createdAt", "expiresAt", tenant_id, user_id)
      VALUES ('${proposal}', '${session}', 'cancel_plan', '{"planId":"${plan}"}', ${q(summary)}, 'write', '${hash}', ${NOW}, ${NOW} + interval '${expiresIn} seconds', ${tenant}, ${user(who)});
    INSERT INTO assistant_message (id, "sessionId", role, content, data, "createdAt", tenant_id)
      VALUES ('${randomUUID()}', '${session}', 'USER', 'Secreto de quien pregunta', NULL, ${NOW}, ${tenant}),
             ('${randomUUID()}', '${session}', 'ASSISTANT', 'Te lo propongo.', ${q(JSON.stringify({ blocks: [block] }))}, ${NOW} + interval '1 second', ${tenant});
    COMMIT;`)
  return { plan, session, proposal, summary, chat: `Charla privada de ${title}` }
}

export const planStatus = (id: string) => sql(`SELECT status FROM agent_plan WHERE id = ${q(id)}`)
/** Confirmaciones de esa propuesta en la auditoría. */
export const timesConfirmed = (id: string) => Number(sql(`SELECT count(*) FROM audit_event WHERE action = 'assistant.proposal.confirmed' AND "entityId" = ${q(id)}`))
