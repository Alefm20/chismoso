"use client"
// Roles: qué puede ver y hacer cada uno. Los de fábrica y el propio solo se miran.
import { useEffect, useMemo, useState } from "react"
import { InfoIcon, PlusIcon } from "lucide-react"
import { toast } from "sonner"
import { TextField } from "@/components/ds/forms/fields"
import { usePermissions, type Permission } from "@/components/ds/permissions/permissions"
import { FormDialog, text, type FieldErrors } from "@/components/ds/screens/form-dialog"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { PageHeader } from "@/components/ds/states/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { EmptyState } from "@/components/ui/empty-state"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useApiQuery } from "@/hooks/use-api-query"
import type { PermissionInfo, Role } from "@/lib/api/access-types"
import { errorMessage, unwrapAction } from "@/lib/api/api-errors"
import { useSession } from "@/lib/session/session-provider"
import { cn } from "@/lib/utils"
import { archiveRole, createRole, listPermissions, listRoles, updateRole } from "@/server-actions/access"

const RESOURCE_LABEL: Record<string, string> = {
  empresa: "Empresa",
  usuarios: "Usuarios",
  roles: "Roles",
  auditoria: "Auditoría",
  catalogo: "Productos",
  tasas: "Tasas",
  competidores: "Competencias",
  contactos: "Contactos de la competencia",
  ofertas: "Ofertas",
  canales: "Canales de recogida",
  estrategias: "Estrategias de recogida",
  ejecuciones: "Recogidas",
  tienda: "Conexión TioDomin",
  estudio: "Estudio de mercado",
  avisos: "Avisos",
  cerebro: "Memoria de la empresa",
  ia: "Asistente",
}
const ACTION_LABEL: Record<string, string> = {
  ver: "Ver",
  editar: "Editar",
  gestionar: "Gestionar",
  maestro: "Catálogo común",
  aprobar: "Aprobar",
  lanzar: "Lanzar",
  usar: "Usar",
  configurar: "Configurar",
}
const labelOf = (map: Record<string, string>, key: string) => map[key] ?? key

/** Filas por recurso y columnas por acción, en el orden de la API. */
export function permissionMatrix(permissions: PermissionInfo[]) {
  const split = permissions.map((p) => p.key.split("."))
  return {
    resources: [...new Set(split.map(([resource]) => resource))],
    actions: [...new Set(split.map(([, action]) => action))],
    byKey: new Map(permissions.map((p) => [p.key, p])),
  }
}

function validateName(form: FormData): FieldErrors {
  const name = text(form, "name")
  return name.length >= 2 && name.length <= 60 ? {} : { name: "Escribe un nombre de 2 a 60 letras" }
}

const nameField = (value?: string) =>
  function NameField(errors: FieldErrors) {
    return <TextField id="role-name" name="name" label="Nombre" defaultValue={value} autoComplete="off" error={errors.name} />
  }

type RoleCardProps = {
  role: Role
  permissions: PermissionInfo[]
  onSaved: () => Promise<void>
  /** Avisa de si hay permisos marcados sin guardar. */
  onDirtyChange: (dirty: boolean) => void
}

function RoleCard({ role, permissions, onSaved, onDirtyChange }: RoleCardProps) {
  const { can } = usePermissions()
  const { me } = useSession()
  const own = role.id === me.role?.id
  const above = role.permissions.some((p) => !can(p as Permission))
  const editable = can("roles.gestionar") && !role.isTemplate && !own && !above
  const [selected, setSelected] = useState<string[]>(role.permissions)
  const [saving, setSaving] = useState(false)
  const { resources, actions, byKey } = useMemo(() => permissionMatrix(permissions), [permissions])
  const added = selected.filter((k) => !role.permissions.includes(k))
  const dirty = added.length > 0 || selected.length !== role.permissions.length
  useEffect(() => {
    onDirtyChange(dirty)
    return () => onDirtyChange(false)
  }, [dirty, onDirtyChange])
  const why = role.isTemplate
    ? "Es un rol de fábrica: no se cambia. Para ajustar permisos, crea uno propio."
    : own
      ? "Es tu rol: tiene que cambiarlo otra persona."
      : above && can("roles.gestionar")
        ? "Tiene permisos que tú no tienes: no puedes cambiarlo."
        : null

  async function save() {
    setSaving(true)
    try {
      unwrapAction(await updateRole(role.id, { permissions: selected as Permission[] }))
      toast.success(`Permisos de «${role.name}» guardados`)
      await onSaved()
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          <h2 className="text-base font-semibold">{role.name}</h2>
          {role.isTemplate && <Badge variant="outline">De fábrica</Badge>}
          <span className="text-xs font-normal text-muted-foreground">{role.memberCount === 1 ? "1 persona" : `${role.memberCount} personas`}</span>
        </CardTitle>
        {why && <p className="text-sm text-muted-foreground">{why}</p>}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <Table aria-label={`Permisos de ${role.name}`}>
          <TableHeader>
            <TableRow>
              <TableHead>Sobre</TableHead>
              {actions.map((a) => (
                <TableHead key={a} className="text-center">
                  {labelOf(ACTION_LABEL, a)}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {resources.map((r) => (
              <TableRow key={r}>
                <TableCell className="font-medium">{labelOf(RESOURCE_LABEL, r)}</TableCell>
                {actions.map((a) => {
                  const key = `${r}.${a}`
                  const info = byKey.get(key)
                  return (
                    <TableCell key={a} className="text-center">
                      {info && (
                        <Checkbox
                          aria-label={`${labelOf(RESOURCE_LABEL, r)}: ${labelOf(ACTION_LABEL, a)}`}
                          title={info.description}
                          checked={selected.includes(key)}
                          disabled={!editable || saving || !can(key as Permission)}
                          onCheckedChange={(on) => setSelected((list) => (on ? [...list, key] : list.filter((k) => k !== key)))}
                        />
                      )}
                    </TableCell>
                  )
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {editable && (
          <>
            {added.length > 0 && (
              <p role="status" className="flex items-start gap-2 rounded-lg border bg-muted/40 p-2 text-sm">
                <InfoIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
                Vas a dar más permisos a este rol. Al guardar dejarán de valer las invitaciones y los enlaces de contraseña pendientes de quienes lo tienen: tendrás que crearlos otra vez.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => void save()} disabled={!dirty || saving}>
                {saving ? "Guardando…" : "Guardar permisos"}
              </Button>
              <Button variant="outline" onClick={() => setSelected(role.permissions)} disabled={!dirty || saving}>
                Descartar
              </Button>
              <span className="flex flex-wrap gap-2 sm:ml-auto">
                <FormDialog
                  title="Cambiar el nombre"
                  trigger={
                    <Button variant="outline" disabled={dirty || saving}>
                      Cambiar nombre
                    </Button>
                  }
                  validate={validateName}
                  successMessage="Nombre cambiado"
                  onSubmit={async (f) => {
                    unwrapAction(await updateRole(role.id, { name: text(f, "name") }))
                    await onSaved()
                  }}
                >
                  {nameField(role.name)}
                </FormDialog>
                <FormDialog
                  title={`¿Archivar «${role.name}»?`}
                  description="Dejará de poder asignarse. Si alguien lo tiene, cámbiale antes el rol."
                  submitLabel="Archivar"
                  successMessage={`Rol «${role.name}» archivado`}
                  destructive
                  trigger={
                    <Button variant="outline" disabled={saving}>
                      Archivar
                    </Button>
                  }
                  onSubmit={async () => {
                    unwrapAction(await archiveRole(role.id))
                    await onSaved()
                  }}
                />
              </span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

export function RolesScreen() {
  const { can } = usePermissions()
  const roles = useApiQuery(async () => unwrapAction(await listRoles()))
  const permissions = useApiQuery(async () => unwrapAction(await listPermissions()))
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [dirty, setDirty] = useState(false)
  /** Rol al que se quiere ir con permisos sin guardar: espera a que se confirme. */
  const [nextId, setNextId] = useState<string | null>(null)
  const current = roles.data?.find((r) => r.id === selectedId) ?? roles.data?.[0]
  const error = roles.error ?? permissions.error

  function open(id: string) {
    if (dirty && id !== current?.id) setNextId(id)
    else setSelectedId(id)
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Roles"
        description="Qué puede ver y hacer cada persona según su rol."
        actions={
          can("roles.gestionar") && (
            <FormDialog
              title="Crear un rol"
              description="Empieza sin permisos. Después marcas en la tabla lo que puede hacer."
              submitLabel="Crear rol"
              successMessage="Rol creado"
              trigger={
                <Button>
                  <PlusIcon aria-hidden />
                  Nuevo rol
                </Button>
              }
              validate={validateName}
              onSubmit={async (f) => {
                const role = unwrapAction(await createRole({ name: text(f, "name"), permissions: [] }))
                await roles.reload()
                open(role.id)
              }}
            >
              {nameField()}
            </FormDialog>
          )
        }
      />
      {error ? (
        <ErrorState description={error} onRetry={() => void Promise.all([roles.reload(), permissions.reload()])} retrying={roles.loading || permissions.loading} />
      ) : !roles.data || !permissions.data ? (
        <LoadingState rows={6} />
      ) : !current ? (
        <EmptyState title="No hay roles" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[14rem_minmax(0,1fr)]">
          <ul aria-label="Roles" className="flex flex-col gap-1">
            {roles.data.map((r) => (
              <li key={r.id}>
                <Button
                  variant="ghost"
                  aria-pressed={r.id === current.id}
                  className={cn("w-full justify-between", r.id === current.id && "bg-muted")}
                  onClick={() => open(r.id)}
                >
                  {r.name}
                  {r.isTemplate && <span className="text-xs text-muted-foreground">de fábrica</span>}
                </Button>
              </li>
            ))}
          </ul>
          <RoleCard key={`${current.id}-${current.permissions.join()}`} role={current} permissions={permissions.data} onSaved={roles.reload} onDirtyChange={setDirty} />
        </div>
      )}
      <FormDialog
        title="¿Descartar los cambios?"
        description={`Has marcado permisos de «${current?.name}» y no los has guardado. Si cambias de rol, se pierden.`}
        submitLabel="Descartar y cambiar"
        successMessage={null}
        destructive
        open={nextId !== null}
        onOpenChange={(o) => !o && setNextId(null)}
        onSubmit={async () => setSelectedId(nextId)}
      />
    </div>
  )
}
