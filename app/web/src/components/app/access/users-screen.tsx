"use client"
// Personas con acceso: ver, invitar, cambiar el rol, desactivar y dar un enlace para
// cambiar la contraseña. Lo que no se puede hacer no se ofrece; la API lo vuelve a mirar.
import { useMemo, useState } from "react"
import { KeyRoundIcon, MailPlusIcon } from "lucide-react"
import { toast } from "sonner"
import { SelectField, TextField } from "@/components/ds/forms/fields"
import { usePermissions, type Permission } from "@/components/ds/permissions/permissions"
import { FormDialog, required, text } from "@/components/ds/screens/form-dialog"
import { ErrorState } from "@/components/ds/states/error-state"
import { LoadingState } from "@/components/ds/states/loading-state"
import { PageHeader } from "@/components/ds/states/page-header"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DataTable, type DataTableColumn } from "@/components/ui/data-table"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { useApiQuery } from "@/hooks/use-api-query"
import type { Member, Role } from "@/lib/api/access-types"
import { errorMessage, unwrapAction } from "@/lib/api/api-errors"
import { formatDate } from "@/lib/date"
import { useSession } from "@/lib/session/session-provider"
import { cancelInvitation, createResetLink, inviteUser, listRoles, listUsers, updateUser } from "@/server-actions/access"
import { LinkDialog, type LinkToShow } from "./link-dialog"
import { RoleSelect } from "./role-select"

const STATUS_LABEL: Record<Member["status"], string> = { ACTIVO: "Activa", DESACTIVADO: "Desactivada", INVITADO: "Invitada" }
const NO_ROLES: Role[] = []
type MemberRow = Member & { editable: boolean; waiting: boolean }
const nameOf = (m: Member) => m.name ?? m.email

export function UsersScreen() {
  const { me } = useSession()
  const { can } = usePermissions()
  // Para dar un rol hay que poder verlos.
  const manage = can("usuarios.gestionar") && can("roles.ver")
  const users = useApiQuery(async () => unwrapAction(await listUsers()))
  const rolesQuery = useApiQuery(async () => (manage ? unwrapAction(await listRoles()) : NO_ROLES), [manage])
  const roles = rolesQuery.data ?? NO_ROLES
  const [busy, setBusy] = useState<string | null>(null)
  const [link, setLink] = useState<LinkToShow | null>(null)

  // Solo se dan, y solo se tocan cuentas con, roles que no superan los permisos propios.
  const assignable = useMemo(() => roles.filter((r) => r.permissions.every((p) => can(p as Permission))), [roles, can])
  const canGive = (roleId: string) => assignable.some((r) => r.id === roleId)
  // La tabla solo repinta las filas si cambian sus datos: lo que usan las celdas va en ellos.
  const members = users.data?.members
  const rows = useMemo<MemberRow[]>(
    () => (members ?? []).map((m) => ({ ...m, editable: manage && m.userId !== me.user.id && assignable.some((r) => r.id === m.roleId), waiting: busy !== null })),
    [members, manage, me.user.id, assignable, busy],
  )

  async function change(member: Member, body: Parameters<typeof updateUser>[1], done: string) {
    setBusy(member.userId)
    try {
      unwrapAction(await updateUser(member.userId, body))
      toast.success(done)
      await users.reload()
    } finally {
      setBusy(null)
    }
  }
  const changeNow = (...args: Parameters<typeof change>) => void change(...args).catch((err) => toast.error(errorMessage(err)))

  async function showResetLink(member: Member) {
    setBusy(member.userId)
    try {
      const created = unwrapAction(await createResetLink(member.userId))
      setLink({ ...created, title: `Enlace para ${nameOf(member)}`, description: "Con él podrá elegir otra contraseña. Los enlaces anteriores dejan de valer." })
    } catch (err) {
      toast.error(errorMessage(err))
    } finally {
      setBusy(null)
    }
  }

  const columns: DataTableColumn<MemberRow>[] = [
    {
      id: "name",
      header: "Nombre",
      meta: { fixed: true, align: "start" },
      cell: ({ row }) => (
        <span className="font-medium">
          {row.original.name ?? "Sin nombre"}
          {row.original.userId === me.user.id && <span className="font-normal text-muted-foreground"> (tú)</span>}
        </span>
      ),
    },
    { id: "email", header: "Correo", meta: { align: "start" }, cell: ({ row }) => row.original.email },
    {
      id: "role",
      header: "Rol",
      meta: { align: "start" },
      cell: ({ row: { original: m } }) =>
        m.editable ? (
          <RoleSelect
            label={`Rol de ${nameOf(m)}`}
            roles={assignable}
            value={m.roleId}
            disabled={m.waiting}
            onChange={(roleId) => changeNow(m, { roleId }, `Rol de ${nameOf(m)} cambiado`)}
          />
        ) : (
          m.roleName
        ),
    },
    {
      id: "status",
      header: "Cuenta",
      cell: ({ row }) => <Badge variant={row.original.status === "ACTIVO" ? "secondary" : "outline"}>{STATUS_LABEL[row.original.status]}</Badge>,
    },
  ]
  if (manage) {
    columns.push({
      id: "actions",
      header: "Acciones",
      size: 260,
      meta: { align: "start" },
      cell: ({ row: { original: m } }) =>
        m.editable && (
          <span className="flex flex-wrap gap-2">
            {m.status === "ACTIVO" ? (
              <>
                <Button variant="outline" size="sm" aria-label={`Enlace de contraseña para ${nameOf(m)}`} disabled={m.waiting} onClick={() => void showResetLink(m)}>
                  <KeyRoundIcon aria-hidden />
                  Contraseña
                </Button>
                <FormDialog
                  title={`¿Desactivar a ${nameOf(m)}?`}
                  description="Saldrá de Chismoso en todos sus equipos y no podrá volver a entrar hasta que reactives su cuenta. Lo que hizo se conserva."
                  submitLabel="Desactivar"
                  successMessage={null}
                  destructive
                  trigger={
                    <Button variant="outline" size="sm" aria-label={`Desactivar a ${nameOf(m)}`} disabled={m.waiting}>
                      Desactivar
                    </Button>
                  }
                  onSubmit={() => change(m, { status: "DESACTIVADO" }, `Cuenta de ${nameOf(m)} desactivada`)}
                />
              </>
            ) : (
              <Button
                variant="outline"
                size="sm"
                aria-label={`Reactivar a ${nameOf(m)}`}
                disabled={m.waiting}
                onClick={() => changeNow(m, { status: "ACTIVO" }, `Cuenta de ${nameOf(m)} reactivada`)}
              >
                Reactivar
              </Button>
            )}
          </span>
        ),
    })
  }

  async function invite(form: FormData) {
    const email = text(form, "email").toLowerCase()
    const created = unwrapAction(await inviteUser({ email, roleId: text(form, "roleId") }))
    setLink({ ...created, title: "Invitación creada", description: `Pásale este enlace a ${email}. Chismoso no manda mensajes: tienes que dárselo tú.` })
    await users.reload()
  }

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title="Usuarios"
        description="Las personas que entran en Chismoso y el rol de cada una."
        actions={
          manage && (
            <FormDialog
              title="Invitar a una persona"
              description="Al terminar verás un enlace para dárselo. Vale 7 días."
              submitLabel="Crear invitación"
              successMessage={null}
              trigger={
                <Button disabled={!rolesQuery.data}>
                  <MailPlusIcon aria-hidden />
                  Invitar
                </Button>
              }
              validate={(f) => ({
                ...(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(f, "email")) ? {} : { email: "Escribe un correo válido" }),
                ...required(f, ["email", "roleId"]),
              })}
              onSubmit={invite}
            >
              {(errors) => (
                <>
                  <TextField id="invite-email" name="email" label="Correo" type="email" autoComplete="off" error={errors.email} />
                  <SelectField
                    id="invite-role"
                    name="roleId"
                    label="Rol"
                    placeholder="Elige un rol"
                    options={assignable.map((r) => ({ value: r.id, label: r.name }))}
                    hint="Solo aparecen los roles que tú puedes dar."
                    error={errors.roleId}
                  />
                </>
              )}
            </FormDialog>
          )
        }
      />
      {rolesQuery.error && <ErrorState title="No se pudieron cargar los roles" description={rolesQuery.error} onRetry={() => void rolesQuery.reload()} retrying={rolesQuery.loading} />}
      {users.error ? (
        <ErrorState description={users.error} onRetry={() => void users.reload()} retrying={users.loading} />
      ) : !users.data ? (
        <LoadingState rows={5} />
      ) : (
        <>
          <DataTable<MemberRow> tableId="usuarios" columns={columns} data={rows} getRowId={(m) => m.userId} rowLabel={nameOf} emptyMessage="Todavía no hay nadie." />
          <section aria-labelledby="pendientes" className="flex flex-col gap-2">
            <h2 id="pendientes" className="text-base font-semibold">
              Invitaciones sin aceptar
            </h2>
            {users.data.invitations.length === 0 ? (
              <p className="text-sm text-muted-foreground">No hay ninguna.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Correo</TableHead>
                    <TableHead>Rol</TableHead>
                    <TableHead>Caduca</TableHead>
                    {manage && <TableHead>Acciones</TableHead>}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.data.invitations.map((i) => (
                    <TableRow key={i.id}>
                      <TableCell>{i.email}</TableCell>
                      <TableCell>{i.roleName}</TableCell>
                      <TableCell>{formatDate(i.expiresAt, "America/Havana")}</TableCell>
                      {manage && (
                        <TableCell>
                          {canGive(i.roleId) && (
                            <FormDialog
                              title={`¿Retirar la invitación de ${i.email}?`}
                              description="Su enlace dejará de valer. Puedes invitarle otra vez cuando quieras."
                              submitLabel="Retirar"
                              successMessage="Invitación retirada"
                              destructive
                              trigger={
                                <Button variant="outline" size="sm" aria-label={`Retirar la invitación de ${i.email}`}>
                                  Retirar
                                </Button>
                              }
                              onSubmit={async () => {
                                unwrapAction(await cancelInvitation(i.id))
                                await users.reload()
                              }}
                            />
                          )}
                        </TableCell>
                      )}
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </section>
        </>
      )}
      <LinkDialog value={link} onClose={() => setLink(null)} />
    </div>
  )
}
