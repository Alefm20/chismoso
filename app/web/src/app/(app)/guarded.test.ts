// @vitest-environment node
import { readFileSync } from "node:fs"
import { join } from "node:path"
import ts from "typescript"
import { describe, expect, it } from "vitest"
import { NAV } from "@/components/app/nav/nav.config"
import { sourceFiles, SRC } from "@/lib/session/source-files.test-data"

// Toda página es un PageGuard: nada se calcula ni se pide antes de comprobar la sesión y el
// permiso en el servidor, que es el mismo del menú.

/** Se abren sin sesión. /design-system es estática y sin datos: solo la cierra proxy.ts. */
const PUBLIC_PAGES = ["(auth)/invitacion", "(auth)/login", "(auth)/recuperar", "(auth)/recuperar/confirmar", "design-system"].map((dir) => `app/${dir}/page.tsx`)

const GUARD_MODULE = "@/components/app/access/page-guard"

/**
 * El permiso (o null) del PageGuard que devuelve la propia página: lo que exporta por defecto
 * tiene que ser una función cuya única instrucción es devolverlo. Undefined si no es así.
 */
function guardOf(source: string): string | null | undefined {
  const file = ts.createSourceFile("page.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const imported = file.statements.some(
    (s) =>
      ts.isImportDeclaration(s) &&
      (s.moduleSpecifier as ts.StringLiteral).text === GUARD_MODULE &&
      s.importClause?.namedBindings !== undefined &&
      ts.isNamedImports(s.importClause.namedBindings) &&
      s.importClause.namedBindings.elements.some((e) => e.name.text === "PageGuard" && !e.propertyName),
  )
  const page = file.statements.find((s) => ts.isFunctionDeclaration(s) && s.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword)) as ts.FunctionDeclaration | undefined
  const [only, ...rest] = page?.body?.statements ?? []
  if (!imported || !only || rest.length || !ts.isReturnStatement(only) || !only.expression) return undefined
  let root: ts.Expression = only.expression
  while (ts.isParenthesizedExpression(root)) root = root.expression
  if (!ts.isJsxElement(root) || root.openingElement.tagName.getText() !== "PageGuard") return undefined
  const [permission, ...others] = root.openingElement.attributes.properties
  if (others.length || !permission || !ts.isJsxAttribute(permission) || permission.name.getText() !== "permission") return undefined
  const value = permission.initializer
  if (value && ts.isStringLiteral(value)) return value.text
  return value && ts.isJsxExpression(value) && value.expression?.kind === ts.SyntaxKind.NullKeyword ? null : undefined
}

const all = sourceFiles().filter((f) => /^app\/(.*\/)?page\.[jt]sx?$/.test(f))
const cases = all
  .filter((f) => !PUBLIC_PAGES.includes(f))
  .map((file) => [`/${file.split("/").slice(1, -1).filter((part) => !/^\(.*\)$/.test(part)).join("/")}`, file] as const)

describe("páginas", () => {
  it("se encuentran", () => {
    expect(cases.length).toBeGreaterThanOrEqual(16)
    expect(all).toEqual(expect.arrayContaining(PUBLIC_PAGES))
  })

  it.each(cases)("%s comprueba sesión y permiso en el servidor", (route, file) => {
    const permission = guardOf(readFileSync(join(SRC, file), "utf8"))
    expect(permission, "la página debe devolver directamente <PageGuard permission=…>").not.toBeUndefined()
    const entry = NAV.find((n) => n.href === route)
    // Una subpágina puede pedir un permiso más estricto que el de su pantalla.
    if (entry) expect(permission).toBe(entry.permission)
    else expect(permission, "una subpágina siempre pide un permiso").toBeTruthy()
  })
})

describe("lo que cuenta como página protegida", () => {
  const IMPORT = `import { PageGuard } from "${GUARD_MODULE}"\n`
  const GOOD = 'export default function Page() {\n  return (\n    <PageGuard permission="tasas.ver">\n      <p />\n    </PageGuard>\n  )\n}\n'

  it("la que devuelve su PageGuard", () => {
    expect(guardOf(IMPORT + GOOD)).toBe("tasas.ver")
    expect(guardOf(IMPORT + GOOD.replace('"tasas.ver"', "{null}"))).toBeNull()
  })

  it.each([
    ["el PageGuard es de otra función", `${IMPORT}export default function Page() {\n  return <Datos />\n}\n${GOOD.replace("export default function Page", "function Otra")}`],
    ["el PageGuard va dentro, no en la raíz", IMPORT + GOOD.replace("<PageGuard", "<div><PageGuard").replace("</PageGuard>", "</PageGuard></div>")],
    ["hace algo antes de devolverlo", IMPORT + GOOD.replace("return", "const datos = leer()\n  return")],
    ["solo a veces lo devuelve", IMPORT + GOOD.replace("return (", "if (x) return <Datos />\n  return (")],
    ["el PageGuard no es el nuestro", `import { PageGuard } from "./otro"\n${GOOD}`],
    ["está en un comentario", `${IMPORT}export default function Page() {\n  // return <PageGuard permission="tasas.ver">\n  return <Datos />\n}\n`],
    ["el permiso no se lee en el código", IMPORT + GOOD.replace('"tasas.ver"', "{permiso}")],
  ])("no vale si %s", (_name, source) => expect(guardOf(source)).toBeUndefined())
})
