import { existsSync, readFileSync, readdirSync, statSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

// S1 · Lo de empleo, mapa, correo y empresas antiguas salió del árbol (queda en
// la etiqueta git legado-findwork). Este test evita que vuelva por descuido.
const ROOT = join(__dirname, "..")
const SRC = __dirname

// schema.d.ts es generado (npm run gen:api) y refleja la API. El kit de
// components/ui no tiene dominio (RULE-002): sus tests usan ejemplos inventados.
const isExcluded = (path: string) =>
  path === "sin-legado.test.ts" || path === "lib/api/schema.d.ts" || path.startsWith("components/ui/")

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
  "e2e/communications.spec.ts",
]

// Rutas retiradas de la web o de la API, escritas como texto de código.
const RETIRED_ROUTES =
  /["'`](?:\/api)?\/(?:map|opportunities|applications|application-email|approvals|interviews|profile|communications|companies|company-[a-z-]+|contact-channels|search|search-definitions|sources|drafts|do-not-contact|scoring-config|assessments|email-templates|evidence|follow-ups|hiring-signals|mail|mail-auth|resumes?)(?=["'`/?#])/

// Frases y nombres propios de lo retirado. «correo» o «email» a secas no entran:
// el acceso y los usuarios los van a necesitar.
const RETIRED_TEXT =
  /leaflet|openstreetmap|\bosm\b|\b(?:en el|abrir) mapa\b|\bempleos?\b|\bempleador(?:es)?\b|candidatura|entrevista|vacante|curr[ií]cul|\bCV\b|gmail|cuenta de correo|(?:enviar|enviado|env[ií]a).{0,12}\bcorreos?\b|\bcorreos? (?:en cola|enviado)|no contactar|outreach|resume-(?:preview|version)|company_?target|job_?opportunit|search_?definition(?!Ids: \[\])/i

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

describe("sin legado de empleo, mapa ni correo", () => {
  it("no quedan las carpetas retiradas", () => {
    expect(RETIRED_PATHS.filter((p) => existsSync(join(ROOT, p)))).toEqual([])
  })

  it("nada enlaza ni llama a una ruta retirada", () => {
    expect(offenders(RETIRED_ROUTES)).toEqual([])
  })

  it("no quedan textos ni identificadores de esas áreas", () => {
    expect(offenders(RETIRED_TEXT)).toEqual([])
  })

  it("no quedan dependencias del mapa", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"))
    const lock = JSON.parse(readFileSync(join(ROOT, "package-lock.json"), "utf8"))
    const declared = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    const locked = Object.keys(lock.packages).map((p) => p.replace(/^.*node_modules\//, ""))
    expect(RETIRED_PACKAGES.filter((p) => declared.includes(p) || locked.includes(p))).toEqual([])
  })
})
