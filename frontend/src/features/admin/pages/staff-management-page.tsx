import { ArrowLeft, LoaderCircle, LogOut, Mail, Pencil, Plus, ShieldCheck, UserRound } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import logo from '../../../assets/logo.png'
import {
  createStaffAccount,
  listStaffAccounts,
  requestPasswordReset,
  updateStaffAccount,
  updateStaffStatus,
  type StaffAccount,
  type StaffAccountInput,
  type StaffRoleKey,
} from '../api'
import { restoreAuthSession, signOut, type AuthSession } from '../../auth/api'

const staffRoles: Array<{ key: StaffRoleKey; label: string }> = [
  { key: 'admin', label: 'Administrator' },
  { key: 'social_worker', label: 'Social Worker' },
  { key: 'caregiver', label: 'Caregiver' },
  { key: 'nurse', label: 'Nurse' },
  { key: 'finance', label: 'Finance' },
  { key: 'maintenance', label: 'Maintenance' },
  { key: 'cook', label: 'Cook' },
]

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'
type Notice = { tone: 'success' | 'warning'; message: string }

function roleLabel(roleKey: StaffRoleKey) {
  return staffRoles.find((role) => role.key === roleKey)?.label ?? roleKey
}

function displayDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

export default function StaffManagementPage() {
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [staff, setStaff] = useState<StaffAccount[]>([])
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

        const staffAccounts = await listStaffAccounts()

        if (active) {
          setStaff(staffAccounts)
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
    setStaff(await listStaffAccounts())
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
    const roleKey = staffRoles.find((role) => role.key === formData.get('roleKey'))?.key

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

  if (pageState === 'loading') {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50">
        <div className="flex items-center gap-3 text-sm font-medium text-wine-900">
          <LoaderCircle aria-hidden="true" className="animate-spin" size={20} />
          Loading staff accounts
        </div>
      </main>
    )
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

  const activeAdminCount = staff.filter(
    (account) => account.status === 'active' && account.roleKey === 'admin',
  ).length

  return (
    <main className="min-h-screen bg-rose-50 px-4 py-6 sm:px-8 sm:py-10">
      <div className="mx-auto max-w-7xl overflow-hidden rounded-[2rem] border border-rose-200/80 bg-white shadow-xl shadow-wine-900/10">
        <header className="flex flex-wrap items-center justify-between gap-5 border-b border-rose-100 px-6 py-5 sm:px-10">
          <a aria-label="Return to Kanlungan ni Maria website" className="w-fit" href="/">
            <img alt="Kanlungan ni Maria" className="h-14 w-auto object-contain" src={logo} />
          </a>
          <div className="flex items-center gap-4">
            <div className="hidden text-right sm:block">
              <p className="font-semibold text-ink">{session?.staff.fullName}</p>
              <p className="mt-1 text-sm text-stone-500">Administrator</p>
            </div>
            <button
              className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-wine-900 px-4 text-sm font-semibold text-wine-900 transition hover:bg-rose-50"
              onClick={handleSignOut}
              type="button"
            >
              <LogOut aria-hidden="true" size={17} />
              Sign out
            </button>
          </div>
        </header>

        <section className="px-6 py-9 sm:px-10 sm:py-12">
          <a
            className="inline-flex items-center gap-2 text-sm font-semibold text-wine-900 underline-offset-4 hover:underline"
            href="/mis"
          >
            <ArrowLeft aria-hidden="true" size={16} />
            Back to MIS
          </a>

          <div className="mt-6 flex flex-wrap items-end justify-between gap-5">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.16em] text-wine-800">
                Administrator tools
              </p>
              <h1 className="mt-2 font-display text-4xl text-wine-950 sm:text-5xl">
                Staff accounts
              </h1>
              <p className="mt-3 max-w-2xl text-sm leading-6 text-stone-600">
                Create accounts, assign system roles, and manage active status. New staff receive a
                one-time password setup link by email.
              </p>
            </div>
            <button
              className="inline-flex min-h-12 items-center gap-2 rounded-xl bg-wine-900 px-5 font-semibold text-white transition hover:bg-wine-950"
              onClick={() => {
                setDialogError('')
                setFormTarget(null)
              }}
              type="button"
            >
              <Plus aria-hidden="true" size={18} />
              Add staff account
            </button>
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

          <div className="mt-8 overflow-hidden rounded-2xl border border-rose-200">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-100 bg-rose-50/70 px-5 py-4">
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

            {staff.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <UserRound aria-hidden="true" className="mx-auto text-wine-800" size={30} />
                <p className="mt-3 font-semibold text-ink">No staff accounts found</p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[900px] text-left text-sm">
                  <thead className="bg-white text-xs uppercase tracking-wide text-stone-500">
                    <tr>
                      <th className="px-5 py-3 font-semibold">Staff member</th>
                      <th className="px-5 py-3 font-semibold">Role</th>
                      <th className="px-5 py-3 font-semibold">Status</th>
                      <th className="px-5 py-3 font-semibold">Created</th>
                      <th className="px-5 py-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rose-100">
                    {staff.map((account) => {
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
                          <td className="px-5 py-4 text-stone-700">{roleLabel(account.roleKey)}</td>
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
        </section>
      </div>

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
                  {staffRoles.map((role) => (
                    <option key={role.key} value={role.key}>
                      {role.label}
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
    </main>
  )
}
