import {
  ArrowLeft,
  LoaderCircle,
  Mail,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import {
  createStaffAccount,
  createStaffRole,
  listStaffAccounts,
  listStaffRoles,
  requestPasswordReset,
  updateStaffAccount,
  updateStaffRolePermissions,
  updateStaffStatus,
  type StaffAccount,
  type StaffAccountInput,
  type StaffRole,
  type StaffRoleKey,
} from '../api'
import { restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../../mis/components/mis-layout'
import MisPageLoading from '../../mis/components/mis-page-loading'

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'
type Notice = { tone: 'success' | 'warning'; message: string }

function roleLabel(roleKey: StaffRoleKey, roles: StaffRole[]) {
  return roles.find((role) => role.roleKey === roleKey)?.displayName ?? roleKey
}

function displayDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function displayDateTime(value: string | null) {
  return value
    ? new Date(value).toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : 'Never'
}

export default function StaffManagementPage() {
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [staff, setStaff] = useState<StaffAccount[]>([])
  const [roles, setRoles] = useState<StaffRole[]>([])
  const [activeTab, setActiveTab] = useState<'users' | 'roles'>('users')
  const [staffSearch, setStaffSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [pageError, setPageError] = useState('')
  const [dialogError, setDialogError] = useState('')
  const [notice, setNotice] = useState<Notice | null>(null)
  const [formTarget, setFormTarget] = useState<StaffAccount | null | undefined>(undefined)
  const [pendingStatusChange, setPendingStatusChange] = useState<{
    staff: StaffAccount
    status: StaffAccount['status']
  } | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isChangingStatus, setIsChangingStatus] = useState(false)
  const [sendingSetupLinkId, setSendingSetupLinkId] = useState<string | null>(null)
  const [roleTarget, setRoleTarget] = useState<StaffRole | null>(null)
  const [permissionSelection, setPermissionSelection] = useState<string[]>([])
  const [roleDialogOpen, setRoleDialogOpen] = useState(false)
  const [isSavingRole, setIsSavingRole] = useState(false)

  useEffect(() => {
    let active = true

    async function initializePage() {
      try {
        const restoredSession = await restoreAuthSession()

        if (!active) {
          return
        }

        if (!restoredSession) {
          window.location.replace('/mis/login')
          return
        }

        if (restoredSession.context !== 'mis') {
          window.location.replace(`/${restoredSession.context}`)
          return
        }

        setSession(restoredSession)

        if (restoredSession.staff.roleKey !== 'admin') {
          setPageState('forbidden')
          return
        }

        const [staffAccounts, systemRoles] = await Promise.all([
          listStaffAccounts(),
          listStaffRoles(),
        ])

        if (active) {
          setStaff(staffAccounts)
          setRoles(systemRoles)
          setPageState('ready')
        }
      } catch (error) {
        if (active) {
          setPageError(
            error instanceof Error
              ? error.message
              : 'Staff account information could not be loaded.',
          )
          setPageState('error')
        }
      }
    }

    void initializePage()

    return () => {
      active = false
    }
  }, [])

  async function reloadStaffAccounts() {
    const [staffAccounts, systemRoles] = await Promise.all([
      listStaffAccounts(),
      listStaffRoles(),
    ])
    setStaff(staffAccounts)
    setRoles(systemRoles)
    return systemRoles
  }

  async function handleSignOut() {
    try {
      await signOut()
      window.location.replace('/mis/login')
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : 'We could not end your session.',
      )
      setPageState('error')
    }
  }

  async function handleSaveStaff(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setNotice(null)
    setPageError('')
    setDialogError('')
    setIsSaving(true)

    const formData = new FormData(event.currentTarget)
    const roleKey = roles.find((role) => role.roleKey === formData.get('roleKey'))?.roleKey

    if (!roleKey) {
      setDialogError('Choose a valid system role.')
      setIsSaving(false)
      return
    }

    const input: StaffAccountInput = {
      fullName: String(formData.get('fullName') ?? ''),
      email: String(formData.get('email') ?? ''),
      phone: String(formData.get('phone') ?? ''),
      gender: String(formData.get('gender') ?? ''),
      roleKey,
    }
    const isEditing = Boolean(formTarget)

    try {
      const savedStaff = formTarget
        ? await updateStaffAccount(formTarget.id, input)
        : await createStaffAccount(input)

      await reloadStaffAccounts()
      setFormTarget(undefined)

      if (isEditing) {
        setNotice({ tone: 'success', message: 'Staff account details were updated.' })
      } else {
        try {
          await requestPasswordReset(savedStaff.email)
          setNotice({
            tone: 'success',
            message: `Account created. A password setup link was sent to ${savedStaff.email}.`,
          })
        } catch {
          setNotice({
            tone: 'warning',
            message: `Account created, but the setup email could not be sent. Use “Send setup link” to retry for ${savedStaff.email}.`,
          })
        }
      }
    } catch (error) {
      setDialogError(error instanceof Error ? error.message : 'The account could not be saved.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleSendSetupLink(account: StaffAccount) {
    setPageError('')
    setNotice(null)
    setSendingSetupLinkId(account.id)

    try {
      await requestPasswordReset(account.email)
      setNotice({
        tone: 'success',
        message: `A password setup or reset link was sent to ${account.email}.`,
      })
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'The email could not be sent.')
    } finally {
      setSendingSetupLinkId(null)
    }
  }

  async function handleConfirmStatusChange() {
    if (!pendingStatusChange) {
      return
    }

    setIsChangingStatus(true)
    setPageError('')
    setDialogError('')

    try {
      await updateStaffStatus(pendingStatusChange.staff.id, pendingStatusChange.status)
      await reloadStaffAccounts()
      setNotice({
        tone: 'success',
        message:
          pendingStatusChange.status === 'deactivated'
            ? 'The staff account was deactivated and its sessions were revoked.'
            : 'The staff account was reactivated.',
      })
      setPendingStatusChange(null)
    } catch (error) {
      setDialogError(
        error instanceof Error ? error.message : 'The account status could not be changed.',
      )
    } finally {
      setIsChangingStatus(false)
    }
  }

  async function handleSaveRolePermissions() {
    if (!roleTarget || roleTarget.roleKey === 'admin') {
      return
    }

    setPageError('')
    setIsSavingRole(true)

    try {
      await updateStaffRolePermissions(roleTarget.roleKey, permissionSelection)
      const updatedRoles = await reloadStaffAccounts()
      setRoleTarget(updatedRoles.find((role) => role.roleKey === roleTarget.roleKey) ?? null)
      setNotice({ tone: 'success', message: 'Role permissions were updated.' })
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'Role permissions could not be saved.')
    } finally {
      setIsSavingRole(false)
    }
  }

  async function handleCreateRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    setPageError('')
    setIsSavingRole(true)

    try {
      const created = await createStaffRole({
        displayName: String(formData.get('displayName') ?? ''),
        description: String(formData.get('description') ?? ''),
        permissionKeys: permissionSelection,
      })
      const updatedRoles = await reloadStaffAccounts()
      setRoleDialogOpen(false)
      setPermissionSelection([])
      const selectedRole = updatedRoles.find((role) => role.roleKey === created.roleKey)
      if (selectedRole) {
        setRoleTarget(selectedRole)
      }
      setActiveTab('roles')
      setNotice({ tone: 'success', message: `${created.displayName} role was created.` })
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'The role could not be created.')
    } finally {
      setIsSavingRole(false)
    }
  }

  if (pageState === 'loading') {
    return <MisPageLoading activeItem="staff" breadcrumbs={['System Operations', 'System Users']} label="Loading staff accounts" onSignOut={() => void handleSignOut()} session={session} />
  }

  if (pageState === 'forbidden') {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4 py-10">
        <section className="w-full max-w-md rounded-3xl border border-rose-200 bg-white p-8 shadow-xl">
          <h1 className="font-display text-3xl text-wine-950">Administrator access required</h1>
          <p className="mt-3 text-sm leading-6 text-stone-600">
            Only an administrator can manage staff accounts.
          </p>
          <a
            className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl bg-wine-900 px-4 font-semibold text-white"
            href="/mis"
          >
            <ArrowLeft aria-hidden="true" size={17} />
            Return to MIS
          </a>
        </section>
      </main>
    )
  }

  if (pageState === 'error') {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4 py-10">
        <section className="w-full max-w-md rounded-3xl border border-rose-200 bg-white p-8 shadow-xl">
          <h1 className="font-display text-3xl text-wine-950">Staff accounts unavailable</h1>
          <p aria-live="polite" className="mt-3 text-sm leading-6 text-red-700" role="alert">
            {pageError}
          </p>
          <a
            className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl bg-wine-900 px-4 font-semibold text-white"
            href="/mis"
          >
            <ArrowLeft aria-hidden="true" size={17} />
            Return to MIS
          </a>
        </section>
      </main>
    )
  }

  if (!session) {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4">
        <p className="text-sm text-red-800" role="alert">
          The administrator session could not be restored. Please sign in again.
        </p>
      </main>
    )
  }

  const activeAdminCount = staff.filter(
    (account) => account.status === 'active' && account.roleKey === 'admin',
  ).length
  const filteredStaff = staff.filter((account) => {
    const search = staffSearch.trim().toLocaleLowerCase()
    return (
      (!search ||
        account.fullName.toLocaleLowerCase().includes(search) ||
        account.email.toLocaleLowerCase().includes(search) ||
        account.staffNumber.toLocaleLowerCase().includes(search)) &&
      (!roleFilter || account.roleKey === roleFilter) &&
      (!statusFilter || account.status === statusFilter)
    )
  })

  return (
    <>
      <MisLayout
        activeItem="staff"
        breadcrumbs={['System Operations', 'System Users']}
        onSignOut={() => void handleSignOut()}
        session={session}
      >
        <section className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">
                System operations
              </p>
              <h1 className="mt-1 text-2xl font-bold text-ink">System Users</h1>
              <p className="mt-1 max-w-2xl text-sm leading-6 text-stone-600">
                Create accounts, assign system roles, and manage active status. New staff receive a
                one-time password setup link by email.
              </p>
            </div>
            {activeTab === 'users' ? (
              <button
                className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white transition hover:bg-[#5e0025]"
                onClick={() => {
                  setDialogError('')
                  setFormTarget(null)
                }}
                type="button"
              >
                <Plus aria-hidden="true" size={18} />
                Add staff account
              </button>
            ) : (
              <button
                className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white transition hover:bg-[#5e0025]"
                onClick={() => {
                  setPermissionSelection([])
                  setRoleDialogOpen(true)
                }}
                type="button"
              >
                <Plus aria-hidden="true" size={18} />
                Add role
              </button>
            )}
          </div>

          {pageError && (
            <p aria-live="polite" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
              {pageError}
            </p>
          )}
          {notice && (
            <p
              aria-live="polite"
              className={`mt-6 rounded-xl px-4 py-3 text-sm ${
                notice.tone === 'success'
                  ? 'bg-emerald-50 text-emerald-900'
                  : 'bg-amber-50 text-amber-900'
              }`}
              role="status"
            >
              {notice.message}
            </p>
          )}

          <div className="flex gap-2 border-b border-[#f1dddd]">
            {[
              { key: 'users', label: 'Users' },
              { key: 'roles', label: 'Roles & permissions' },
            ].map((tab) => (
              <button
                aria-pressed={activeTab === tab.key}
                className={`border-b-2 px-4 py-3 text-sm font-semibold ${
                  activeTab === tab.key
                    ? 'border-[#78002f] text-[#78002f]'
                    : 'border-transparent text-stone-600'
                }`}
                key={tab.key}
                onClick={() => setActiveTab(tab.key as 'users' | 'roles')}
                type="button"
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === 'users' ? (
          <div className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#f1dddd] bg-[#fff9f9] px-4 py-3">
              <div>
                <h2 className="font-semibold text-wine-950">System users</h2>
                <p className="mt-1 text-sm text-stone-600">
                  {staff.length} account{staff.length === 1 ? '' : 's'} · no account records are deleted
                </p>
              </div>
              <span className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-wine-900">
                <ShieldCheck aria-hidden="true" size={15} />
                {activeAdminCount} active administrator{activeAdminCount === 1 ? '' : 's'}
              </span>
            </div>

            <div className="grid gap-3 border-b border-[#f1dddd] p-4 sm:grid-cols-3">
              <label className="relative">
                <Search aria-hidden="true" className="absolute left-3 top-3 text-stone-400" size={16} />
                <input
                  aria-label="Search staff accounts"
                  className="min-h-10 w-full rounded-md border border-stone-300 pl-9 pr-3 text-sm outline-none focus:border-wine-800"
                  onChange={(event) => setStaffSearch(event.target.value)}
                  placeholder="Search name, email or staff ID"
                  value={staffSearch}
                />
              </label>
              <select
                aria-label="Filter by role"
                className="min-h-10 rounded-md border border-stone-300 bg-white px-3 text-sm"
                onChange={(event) => setRoleFilter(event.target.value)}
                value={roleFilter}
              >
                <option value="">All roles</option>
                {roles.map((role) => (
                  <option key={role.roleKey} value={role.roleKey}>{role.displayName}</option>
                ))}
              </select>
              <select
                aria-label="Filter by status"
                className="min-h-10 rounded-md border border-stone-300 bg-white px-3 text-sm"
                onChange={(event) => setStatusFilter(event.target.value)}
                value={statusFilter}
              >
                <option value="">All statuses</option>
                <option value="active">Active</option>
                <option value="deactivated">Deactivated</option>
              </select>
            </div>

            {filteredStaff.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <UserRound aria-hidden="true" className="mx-auto text-wine-800" size={30} />
                <p className="mt-3 font-semibold text-ink">No staff accounts found</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1120px] text-left text-sm">
                  <thead className="bg-white text-xs uppercase tracking-wide text-stone-500">
                    <tr>
                      <th className="px-5 py-3 font-semibold">Staff member</th>
                      <th className="px-5 py-3 font-semibold">Staff ID</th>
                      <th className="px-5 py-3 font-semibold">Role</th>
                      <th className="px-5 py-3 font-semibold">Status</th>
                      <th className="px-5 py-3 font-semibold">Last sign-in</th>
                      <th className="px-5 py-3 font-semibold">Created</th>
                      <th className="px-5 py-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rose-100">
                    {filteredStaff.map((account) => {
                      const deactivationAvailableAt = account.deactivationAvailableAt
                        ? new Date(account.deactivationAvailableAt)
                        : null
                      const cooldownActive = deactivationAvailableAt !== null
                      const isSelf = account.id === session?.staff.id
                      const cannotDeactivate =
                        account.status !== 'active' ||
                        isSelf ||
                        cooldownActive ||
                        (account.roleKey === 'admin' && activeAdminCount <= 1)

                      return (
                        <tr className="align-top" key={account.id}>
                          <td className="px-5 py-4">
                            <p className="font-semibold text-ink">
                              {account.fullName}
                              {isSelf && <span className="ml-2 text-xs font-normal text-stone-500">You</span>}
                            </p>
                            <p className="mt-1 text-stone-600">{account.email}</p>
                            {account.phone && <p className="mt-1 text-xs text-stone-500">{account.phone}</p>}
                          </td>
                          <td className="px-5 py-4 font-mono text-xs text-stone-700">{account.staffNumber}</td>
                          <td className="px-5 py-4 text-stone-700">{roleLabel(account.roleKey, roles)}</td>
                          <td className="px-5 py-4">
                            <span
                              className={`rounded-full px-3 py-1 text-xs font-semibold ${
                                account.status === 'active'
                                  ? 'bg-emerald-50 text-emerald-800'
                                  : 'bg-stone-100 text-stone-700'
                              }`}
                            >
                              {account.status === 'active' ? 'Active' : 'Deactivated'}
                            </span>
                            {cooldownActive && account.status === 'active' && (
                              <p className="mt-2 max-w-48 text-xs leading-5 text-amber-800">
                                Deactivation available {displayDate(deactivationAvailableAt.toISOString())}
                              </p>
                            )}
                          </td>
                          <td className="px-5 py-4 text-xs text-stone-600">{displayDateTime(account.lastSignInAt)}</td>
                          <td className="px-5 py-4 text-stone-600">{displayDate(account.createdAt)}</td>
                          <td className="px-5 py-4">
                            <div className="flex flex-wrap gap-2">
                              <button
                                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-stone-300 px-3 text-xs font-semibold text-stone-700 hover:bg-stone-50"
                                onClick={() => {
                                  setDialogError('')
                                  setFormTarget(account)
                                }}
                                type="button"
                              >
                                <Pencil aria-hidden="true" size={14} />
                                Edit
                              </button>
                              {account.status === 'active' && (
                                <button
                                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-wine-200 px-3 text-xs font-semibold text-wine-900 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                                  disabled={sendingSetupLinkId === account.id}
                                  onClick={() => void handleSendSetupLink(account)}
                                  type="button"
                                >
                                  {sendingSetupLinkId === account.id ? (
                                    <LoaderCircle aria-hidden="true" className="animate-spin" size={14} />
                                  ) : (
                                    <Mail aria-hidden="true" size={14} />
                                  )}
                                  Send setup link
                                </button>
                              )}
                              {account.status === 'active' ? (
                                <button
                                  className="min-h-9 rounded-lg border border-red-200 px-3 text-xs font-semibold text-red-800 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50"
                                  disabled={cannotDeactivate}
                                  onClick={() => {
                                    setDialogError('')
                                    setPendingStatusChange({
                                      staff: account,
                                      status: 'deactivated',
                                    })
                                  }}
                                  title={
                                    isSelf
                                      ? 'You cannot deactivate your own account.'
                                      : cooldownActive
                                        ? 'An account cannot be deactivated within 14 days of reactivation.'
                                        : account.roleKey === 'admin' && activeAdminCount <= 1
                                          ? 'At least one active administrator must remain.'
                                          : undefined
                                  }
                                  type="button"
                                >
                                  Deactivate
                                </button>
                              ) : (
                                <button
                                  className="min-h-9 rounded-lg border border-emerald-200 px-3 text-xs font-semibold text-emerald-900 hover:bg-emerald-50"
                                  onClick={() => {
                                    setDialogError('')
                                    setPendingStatusChange({ staff: account, status: 'active' })
                                  }}
                                  type="button"
                                >
                                  Reactivate
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          ) : (
            <section className="grid gap-5 lg:grid-cols-[minmax(220px,0.8fr)_minmax(0,1.8fr)]">
              <div className="rounded-lg border border-[#f1dddd] bg-white p-3">
                <h2 className="px-2 py-2 text-sm font-semibold text-wine-950">System roles</h2>
                <div className="grid gap-1">
                  {roles.map((role) => (
                    <button
                      className={`rounded-md px-3 py-3 text-left ${
                        roleTarget?.roleKey === role.roleKey
                          ? 'bg-rose-50 text-wine-900'
                          : 'hover:bg-stone-50'
                      }`}
                      key={role.roleKey}
                      onClick={() => {
                        setRoleTarget(role)
                        setPermissionSelection(
                          role.permissions.filter((permission) => permission.allowed).map((permission) => permission.key),
                        )
                      }}
                      type="button"
                    >
                      <span className="block text-sm font-semibold">{role.displayName}</span>
                      <span className="mt-1 block text-xs text-stone-500">
                        {role.isSystem ? 'System role' : 'Custom role'}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
                {roleTarget ? (
                  <>
                    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#f1dddd] bg-[#fff9f9] px-4 py-4">
                      <div>
                        <h2 className="font-semibold text-wine-950">{roleTarget.displayName}</h2>
                        <p className="mt-1 text-sm text-stone-600">{roleTarget.description}</p>
                      </div>
                      {roleTarget.roleKey !== 'admin' && (
                        <button
                          className="min-h-9 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white disabled:opacity-60"
                          disabled={isSavingRole}
                          onClick={() => void handleSaveRolePermissions()}
                          type="button"
                        >
                          {isSavingRole ? 'Saving' : 'Save permissions'}
                        </button>
                      )}
                    </div>
                    <div className="divide-y divide-rose-100">
                      {Array.from(
                        roleTarget.permissions.reduce((groups, permission) => {
                          const group = groups.get(permission.moduleKey) ?? []
                          group.push(permission)
                          groups.set(permission.moduleKey, group)
                          return groups
                        }, new Map<string, typeof roleTarget.permissions>()),
                      ).map(([moduleKey, permissions]) => (
                        <fieldset className="grid gap-2 px-4 py-4 sm:grid-cols-2" key={moduleKey}>
                          <legend className="text-sm font-bold capitalize text-wine-950">
                            {moduleKey.replaceAll('_', ' ')}
                          </legend>
                          {permissions.map((permission) => (
                            <label className="flex items-start gap-2 text-sm text-stone-700" key={permission.key}>
                              <input
                                checked={
                                  roleTarget.roleKey === 'admin' ||
                                  permissionSelection.includes(permission.key)
                                }
                                disabled={
                                  roleTarget.roleKey === 'admin' ||
                                  permission.key.startsWith('system.') ||
                                  permission.key === 'reports.activity'
                                }
                                onChange={(event) => {
                                  setPermissionSelection((current) =>
                                    event.target.checked
                                      ? [...current, permission.key]
                                      : current.filter((key) => key !== permission.key),
                                  )
                                }}
                                type="checkbox"
                              />
                              <span>{permission.label}</span>
                            </label>
                          ))}
                        </fieldset>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="grid min-h-60 place-items-center px-6 text-center text-sm text-stone-600">
                    Select a role to review its module permissions.
                  </div>
                )}
              </div>
            </section>
          )}
        </section>
      </MisLayout>

      {formTarget !== undefined && (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-wine-950/50 p-4">
          <section
            aria-labelledby="staff-form-title"
            aria-modal="true"
            className="my-auto w-full max-w-2xl rounded-3xl bg-white p-6 shadow-2xl sm:p-8"
            role="dialog"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-2xl text-wine-950" id="staff-form-title">
                  {formTarget ? 'Edit staff account' : 'Add staff account'}
                </h2>
                <p className="mt-2 text-sm leading-5 text-stone-600">
                  {formTarget
                    ? 'Update staff profile and assigned system role.'
                    : 'A one-time password setup link will be sent to the staff member’s email.'}
                </p>
              </div>
              <button
                aria-label="Close form"
                className="rounded-lg px-3 py-2 text-sm font-semibold text-stone-600 hover:bg-stone-100"
                onClick={() => {
                  setDialogError('')
                  setFormTarget(undefined)
                }}
                type="button"
              >
                Close
              </button>
            </div>

            {dialogError && (
              <p aria-live="polite" className="mt-4 text-sm text-red-700" role="alert">
                {dialogError}
              </p>
            )}

            <form className="mt-6 grid gap-4 sm:grid-cols-2" onSubmit={handleSaveStaff}>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Full name
                <input
                  autoComplete="name"
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.fullName ?? ''}
                  maxLength={120}
                  minLength={2}
                  name="fullName"
                  required
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Work email
                <input
                  autoComplete="email"
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.email ?? ''}
                  maxLength={254}
                  name="email"
                  required
                  type="email"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                System role
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.roleKey ?? 'caregiver'}
                  name="roleKey"
                  required
                >
                  {roles.map((role) => (
                    <option key={role.roleKey} value={role.roleKey}>
                      {role.displayName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Phone <span className="font-normal text-stone-500">(optional)</span>
                <input
                  autoComplete="tel"
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.phone ?? ''}
                  maxLength={32}
                  name="phone"
                  type="tel"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink sm:col-span-2">
                Gender <span className="font-normal text-stone-500">(optional)</span>
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.gender ?? ''}
                  maxLength={32}
                  name="gender"
                />
              </label>
              <div className="flex flex-col-reverse gap-3 border-t border-rose-100 pt-4 sm:col-span-2 sm:flex-row sm:justify-end">
                <button
                  className="min-h-11 rounded-xl border border-stone-300 px-4 font-semibold text-stone-700 hover:bg-stone-50"
                  onClick={() => {
                    setDialogError('')
                    setFormTarget(undefined)
                  }}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-wine-900 px-5 font-semibold text-white hover:bg-wine-950 disabled:cursor-wait disabled:opacity-60"
                  disabled={isSaving}
                  type="submit"
                >
                  {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={17} />}
                  {isSaving ? 'Saving' : formTarget ? 'Save changes' : 'Create account'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {roleDialogOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-wine-950/50 p-4">
          <section
            aria-labelledby="role-form-title"
            aria-modal="true"
            className="my-auto w-full max-w-2xl rounded-3xl bg-white p-6 shadow-2xl sm:p-8"
            role="dialog"
          >
            <h2 className="font-display text-2xl text-wine-950" id="role-form-title">
              Add system role
            </h2>
            <p className="mt-2 text-sm leading-5 text-stone-600">
              Select only the permissions required for this role. Administrators retain full access.
            </p>
            {pageError && (
              <p aria-live="polite" className="mt-4 text-sm text-red-700" role="alert">
                {pageError}
              </p>
            )}
            <form className="mt-5 grid gap-4" onSubmit={handleCreateRole}>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Role name
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal"
                  maxLength={80}
                  minLength={2}
                  name="displayName"
                  required
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Description
                <textarea
                  className="min-h-20 rounded-xl border border-stone-300 p-3 font-normal"
                  maxLength={300}
                  name="description"
                  rows={3}
                />
              </label>
              <fieldset className="grid gap-3 rounded-xl border border-rose-100 p-4 sm:grid-cols-2">
                <legend className="px-1 text-sm font-semibold text-wine-950">Permissions</legend>
                {(roles[0]?.permissions ?? []).map((permission) => (
                  <label className="flex items-start gap-2 text-sm text-stone-700" key={permission.key}>
                    <input
                      checked={permissionSelection.includes(permission.key)}
                      disabled={permission.key.startsWith('system.') || permission.key === 'reports.activity'}
                      onChange={(event) => {
                        setPermissionSelection((current) =>
                          event.target.checked
                            ? [...current, permission.key]
                            : current.filter((key) => key !== permission.key),
                        )
                      }}
                      type="checkbox"
                    />
                    <span>{permission.label}</span>
                  </label>
                ))}
              </fieldset>
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <button
                  className="min-h-11 rounded-xl border border-stone-300 px-4 font-semibold text-stone-700"
                  onClick={() => setRoleDialogOpen(false)}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="min-h-11 rounded-xl bg-wine-900 px-5 font-semibold text-white disabled:opacity-60"
                  disabled={isSavingRole}
                  type="submit"
                >
                  {isSavingRole ? 'Creating' : 'Create role'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {pendingStatusChange && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-wine-950/50 p-4">
          <section
            aria-labelledby="status-confirm-title"
            aria-modal="true"
            className="w-full max-w-md rounded-3xl bg-white p-6 shadow-2xl sm:p-8"
            role="dialog"
          >
            <h2 className="font-display text-2xl text-wine-950" id="status-confirm-title">
              {pendingStatusChange.status === 'deactivated'
                ? 'Deactivate this account?'
                : 'Reactivate this account?'}
            </h2>
            <p className="mt-3 text-sm leading-6 text-stone-600">
              {pendingStatusChange.status === 'deactivated'
                ? `${pendingStatusChange.staff.fullName} will lose access immediately, and active sessions will be revoked. The account record will be kept.`
                : `${pendingStatusChange.staff.fullName} will be able to sign in again. This account cannot be deactivated for 14 days after reactivation.`}
            </p>
            {dialogError && (
              <p aria-live="polite" className="mt-4 text-sm text-red-700" role="alert">
                {dialogError}
              </p>
            )}
            <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button
                className="min-h-11 rounded-xl border border-stone-300 px-4 font-semibold text-stone-700 hover:bg-stone-50"
                onClick={() => {
                  setDialogError('')
                  setPendingStatusChange(null)
                }}
                type="button"
              >
                Cancel
              </button>
              <button
                className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 font-semibold text-white disabled:cursor-wait disabled:opacity-60 ${
                  pendingStatusChange.status === 'deactivated'
                    ? 'bg-red-800 hover:bg-red-900'
                    : 'bg-wine-900 hover:bg-wine-950'
                }`}
                disabled={isChangingStatus}
                onClick={() => void handleConfirmStatusChange()}
                type="button"
              >
                {isChangingStatus && <LoaderCircle aria-hidden="true" className="animate-spin" size={17} />}
                {isChangingStatus
                  ? 'Updating'
                  : pendingStatusChange.status === 'deactivated'
                    ? 'Confirm deactivation'
                    : 'Confirm reactivation'}
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  )
}
