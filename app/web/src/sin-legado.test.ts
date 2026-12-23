import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

// S1 · Lo de empleo, mapa, correo y empresas antiguas salió del árbol (queda en
// la etiqueta git legado-findwork). Este test evita que vuelva por descuido.
const ROOT = join(__dirname, "..")
const SRC = __dirname

const isExcluded = (path: string) =>
  // Este mismo archivo nombra todo lo retirado.
  path === "sin-legado.test.ts" ||
  // Generado con `npm run gen:api` a partir de la API: se regenera al integrar
  // y no se edita a mano, así que aquí no se puede limpiar.
  path === "lib/api/schema.d.ts" ||
  // El kit no tiene dominio (RULE-002): sus tests usan ejemplos inventados.
  path.startsWith("components/ui/")

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) return files(full)
    return /\.(tsx?|css)$/.test(name) ? [full] : []
  })
}

const RETIRED_PATHS = [
  ...["map", "opportunities", "applications", "interviews", "profile", "communications", "companies", "search"].map(
    (r) => `src/app/(app)/${r}`,
  ),
  ...["applications", "interviews", "profile"].map((r) => `src/app/api/${r}`),
  ...["map", "opportunities", "applications", "interviews", "profile", "communications", "companies", "search", "search-activity"].map(
    (r) => `src/components/app/${r}`,
  ),
  ...["preview", "version"].map((r) => `src/app/api/assistant/proposals/[id]/${r}`),
  ...[
    "applications", "communications", "companies", "company-enrichment", "company-searches", "do-not-contact",
    "interviews", "mail", "opportunities", "profile", "search", "settings",
  ].map((f) => `src/server-actions/${f}.ts`),
  ...[
    "application-package", "application", "communication", "company", "interview", "mail", "opportunity",
    "profile", "scoring", "search", "send",
  ].map((f) => `src/lib/api/${f}-types.ts`),
  ...["company-card", "pdf-preview", "resume-version-block", "resume-version-review"].map(
    (f) => `src/components/assistant/cards/${f}.tsx`,
  ),
  "src/components/assistant/chat/resume-pane.tsx",
  ...["active-config-section", "do-not-contact-section", "send-settings-section", "version-history-table"].map(
    (f) => `src/components/app/settings/${f}.tsx`,
  ),
  "e2e/communications.spec.ts",
]

// Rutas retiradas de la web o de la API, al empezar un texto o tras una
// interpolación (`${process.env.API_URL}/drafts`).
const RETIRED_ROUTES =
  /(?:["'`]|\$\{[^}]*\})(?:\/api|\/dashboard)?\/(?:map|opportunities|applications|application-email|approvals|interviews|profile|communications|companies|company-[a-z-]+|contact-channels|search|search-definitions|sources|drafts|do-not-contact|scoring-config|assessments|email-templates|evidence|follow-ups|hiring-signals|mail|mail-auth|resumes?)(?=["'`/?#$])|\/assistant\/proposals\/[^"'`\s]+\/(?:preview|version)\b/

// Importaciones de módulos retirados, con alias o relativas.
const RETIRED_IMPORTS =
  /["'/](?:application-package|application|communication|company|interview|mail|opportunity|profile|scoring|search|send)-types["']|server-actions\/(?:applications|communications|companies|company-[a-z]+|do-not-contact|interviews|mail|opportunities|profile|search|settings)["']|components\/app\/(?:map|opportunities|applications|interviews|profile|communications|companies|search|search-activity)\/|\/(?:company-card|pdf-preview|resume-[a-z-]+)["']/

// Tools, avisos y campos de la API retirada, y sus etiquetas de menú.
const RETIRED_IDENTIFIERS =
  /SEND_QUEUE|\bINTERVIEW\b|sendLimits|draftsPerDay|DoNotContact|scoringConfig|ScoringConfig|\w*_compan(?:y|ies)\b|\w+_osm_\w+|\w+_(?:resumes?|opportunit(?:y|ies))\b|(?:research_offer|get_offer_research|list_saved_offers|add_manual_offer)\b|\w+_resume_\w+|\w+_email_draft\b|prepare_application|application_email|(?:get|read)_profile|trigger_search|\b(?:JobOpportunity|Opportunity|Application|SearchRun)\b|(?:list|update|suggest)_skills|(?:label: |>\s*)["']?(?:Mapa|Oportunidades|Comunicaciones|Centro de búsqueda)\b/

// Frases y nombres propios de lo retirado. «correo» o «email» a secas no entran:
// el acceso y los usuarios los van a necesitar.
const RETIRED_TEXT =
  /leaflet|openstreetmap|\bosm\b|\b(?:en el|abrir) mapa\b|\bempleos?\b|\bempleador(?:es)?\b|candidatura|entrevista|vacante|curr[ií]cul|\bCV\b|gmail|cuenta de correo|(?:enviar|enviado|env[ií]a).{0,12}\bcorreos?\b|\bcorreos? (?:en cola|enviado)|no contactar|borrador(?:es)? esperan?|outreach|resume-(?:preview|version)|company_?target|job_?opportunit|search_?definition(?!Ids: \[\])/i

const RETIRED_PACKAGES = ["leaflet", "leaflet.markercluster", "react-leaflet", "@types/leaflet", "@types/leaflet.markercluster"]

function offenders(pattern: RegExp): string[] {
  return files(SRC)
    .filter((f) => !isExcluded(relative(SRC, f)))
    .flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .flatMap((line, i) => (pattern.test(line) ? [`${relative(SRC, f)}:${i + 1}: ${line.trim().slice(0, 120)}`] : [])),
    )
}

// Nombre anterior de la app. Lo que sigue llevándolo a propósito, y nada más:
const OLD_NAME = /findwork/i
const OLD_NAME_ALLOWED: [string, RegExp][] = [
  ["claves de localStorage: cambiarlas perdería las preferencias guardadas", /["'`]findwork\.(?:assistant|table|legacy)\.[\w.$]+/g],
  ["eventos internos que acompañan a esas claves", /["'`]findwork:(?:assistant-sidebar|table-preferences)["'`]/g],
  ["prefijo de tools en registros antiguos", /mcp__findwork__/g],
]
// Nombran lo que comprueban que no sale.
const OLD_NAME_TESTS = ["sin-legado.test.ts", "components/app/page-placeholder.test.tsx"]

const withoutAllowed = (line: string) => OLD_NAME_ALLOWED.reduce((text, [, allowed]) => text.replace(allowed, ""), line)

describe("sin legado de empleo, mapa ni correo", () => {
  it("no quedan las carpetas ni los archivos retirados", () => {
    expect(RETIRED_PATHS.filter((p) => existsSync(join(ROOT, p)))).toEqual([])
  })

  it("nada enlaza ni llama a una ruta retirada", () => {
    expect(offenders(RETIRED_ROUTES)).toEqual([])
  })

  it("nada importa un módulo retirado", () => {
    expect(offenders(RETIRED_IMPORTS)).toEqual([])
  })

  it("no quedan tools, avisos, campos ni menús retirados", () => {
    expect(offenders(RETIRED_IDENTIFIERS)).toEqual([])
  })

  it("no quedan textos ni identificadores de esas áreas", () => {
    expect(offenders(RETIRED_TEXT)).toEqual([])
  })

  it("no queda el nombre anterior de la app, salvo las excepciones escritas", () => {
    const hits = files(SRC)
      .filter((f) => !OLD_NAME_TESTS.includes(relative(SRC, f)))
      .flatMap((f) =>
        readFileSync(f, "utf8")
          .split("\n")
          .flatMap((line, i) => (OLD_NAME.test(withoutAllowed(line)) ? [`${relative(SRC, f)}:${i + 1}: ${line.trim().slice(0, 120)}`] : [])),
      )
    expect(hits).toEqual([])
    expect(JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).name).not.toMatch(OLD_NAME)
    expect(existsSync(join(ROOT, "public/brand/fw-logo.png"))).toBe(false)
  })

  it("cada excepción del nombre anterior sigue haciendo falta", () => {
    const text = files(SRC)
      .filter((f) => relative(SRC, f) !== "sin-legado.test.ts")
      .map((f) => readFileSync(f, "utf8"))
      .join("\n")
    for (const [why, allowed] of OLD_NAME_ALLOWED) expect(text.match(allowed), why).not.toBeNull()
  })

  it("no quedan dependencias del mapa", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"))
    const lock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8"))
    const declared = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    const locked = Object.keys(lock.packages).map((p) => p.replace(/^.*node_modules\//, ""))
    expect(RETIRED_PACKAGES.filter((p) => declared.includes(p) || locked.includes(p))).toEqual([])
  })
})
