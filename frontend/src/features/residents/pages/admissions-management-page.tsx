import { ArrowLeft, ClipboardPlus, LoaderCircle, Pencil, Plus } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../../mis/components/mis-layout'
import {
  closeAdmission,
  createAdmission,
  listAdmissions,
  updateAdmission,
  type AdmissionApplication,
  type AdmissionInput,
  type AdmissionNameStatus,
  type AdmissionReferralSource,
  type AdmissionSex,
} from '../admissions-api'

const nameStatuses: Array<{ key: AdmissionNameStatus; label: string }> = [
  { key: 'known', label: 'Known name' },
  { key: 'assigned', label: 'Assigned name' },
  { key: 'unknown', label: 'Unknown' },
]

const sexOptions: Array<{ key: AdmissionSex; label: string }> = [
  { key: 'unknown', label: 'Unknown' },
  { key: 'female', label: 'Female' },
  { key: 'male', label: 'Male' },
]

const referralSources: Array<{ key: AdmissionReferralSource; label: string }> = [
  { key: 'family', label: 'Family' },
  { key: 'barangay', label: 'Barangay' },
  { key: 'police', label: 'Police' },
  { key: 'hospital', label: 'Hospital' },
  { key: 'self', label: 'Self-referred' },
  { key: 'other', label: 'Other' },
]

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'
type AdmissionTab = 'in_progress' | 'closed'

function optionFor<T extends string>(
  options: Array<{ key: T; label: string }>,
  value: FormDataEntryValue | null,
) {
  return options.find((option) => option.key === value)?.key
}

function labelFor<T extends string>(options: Array<{ key: T; label: string }>, key: T) {
  return options.find((option) => option.key === key)?.label ?? key
}

function displayDate(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function daysBetween(value: string, end: string | null | undefined, today: Date) {
  const [year, month, day] = value.split('-').map(Number)
  const started = Date.UTC(year, month - 1, day)
  const endDate = end ? new Date(end) : today
  const endUtc = Date.UTC(endDate.getFullYear(), endDate.getMonth(), endDate.getDate())
  return Math.max(0, Math.floor((endUtc - started) / 86_400_000))
}

function sortAdmissions(records: AdmissionApplication[]) {
  return [...records].sort(
    (left, right) =>
      Number(left.status !== 'in_progress') - Number(right.status !== 'in_progress') ||
      right.referralDate.localeCompare(left.referralDate) ||
      right.admissionNumber.localeCompare(left.admissionNumber),
  )
}

export default function AdmissionsManagementPage() {
  const [today] = useState(() => new Date())
  const todayDateValue = today.toISOString().slice(0, 10)
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [admissions, setAdmissions] = useState<AdmissionApplication[]>([])
  const [tab, setTab] = useState<AdmissionTab>('in_progress')
  const [pageError, setPageError] = useState('')
  const [dialogError, setDialogError] = useState('')
  const [notice, setNotice] = useState('')
  const [formTarget, setFormTarget] = useState<AdmissionApplication | null | undefined>(undefined)
  const [pendingClosure, setPendingClosure] = useState<AdmissionApplication | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isClosing, setIsClosing] = useState(false)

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

        if (
          restoredSession.staff.roleKey !== 'admin' &&
          restoredSession.staff.roleKey !== 'social_worker'
        ) {
          setPageState('forbidden')
          return
        }

        const records = await listAdmissions()

        if (active) {
          setAdmissions(records)
          setPageState('ready')
        }
      } catch (error) {
        if (active) {
          setPageError(
            error instanceof Error ? error.message : 'Admission applications could not be loaded.',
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

  const visibleAdmissions = useMemo(
    () =>
      admissions.filter((admission) =>
        tab === 'in_progress' ? admission.status === 'in_progress' : admission.status !== 'in_progress',
      ),
    [admissions, tab],
  )

  async function handleSignOut() {
    try {
      await signOut()
      window.location.replace('/mis/login')
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'We could not end your session.')
    }
  }

  async function handleSaveAdmission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setDialogError('')
    setPageError('')
    setNotice('')
    setIsSaving(true)

    const formData = new FormData(event.currentTarget)
    const nameStatus = optionFor(nameStatuses, formData.get('nameStatus'))
    const sex = optionFor(sexOptions, formData.get('sex'))
    const referralSource = optionFor(referralSources, formData.get('referralSource'))

    if (!nameStatus || !sex || !referralSource) {
      setDialogError('Choose a valid value for each referral category.')
      setIsSaving(false)
      return
    }

    const input: AdmissionInput = {
      applicantName: String(formData.get('applicantName') ?? ''),
      nameStatus,
      sex,
      referralSource,
      referredBy: String(formData.get('referredBy') ?? '').trim() || null,
      referralDate: String(formData.get('referralDate') ?? ''),
      reason: String(formData.get('reason') ?? ''),
    }

    try {
      const savedAdmission = formTarget
        ? await updateAdmission(formTarget.id, input)
        : await createAdmission(input)

      if (formTarget) {
        setAdmissions((current) =>
          sortAdmissions(
            current.map((admission) =>
              admission.id === savedAdmission.id ? savedAdmission : admission,
            ),
          ),
        )
        setNotice('Referral details updated.')
      } else {
        setAdmissions((current) => sortAdmissions([savedAdmission, ...current]))
        setNotice('Admission application created.')
      }

      setFormTarget(undefined)
    } catch (error) {
      setDialogError(
        error instanceof Error ? error.message : 'The admission application could not be saved.',
      )
    } finally {
      setIsSaving(false)
    }
  }

  async function handleCloseAdmission(status: 'declined' | 'withdrawn') {
    if (!pendingClosure) {
      return
    }

    setPageError('')
    setIsClosing(true)

    try {
      const closedAdmission = await closeAdmission(pendingClosure.id, status)
      setAdmissions((current) =>
        sortAdmissions(
          current.map((admission) =>
            admission.id === closedAdmission.id ? closedAdmission : admission,
          ),
        ),
      )
      setNotice(
        status === 'declined'
          ? 'Application marked as declined.'
          : 'Application marked as withdrawn.',
      )
      setPendingClosure(null)
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : 'The admission application could not be closed.',
      )
    } finally {
      setIsClosing(false)
    }
  }

  if (pageState === 'loading') {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50">
        <div className="flex items-center gap-3 text-sm font-medium text-wine-900">
          <LoaderCircle aria-hidden="true" className="animate-spin" size={20} />
          Loading admissions
        </div>
      </main>
    )
  }

  if (pageState === 'forbidden' || pageState === 'error') {
    const forbidden = pageState === 'forbidden'

    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4 py-10">
        <section className="w-full max-w-md rounded-3xl border border-rose-200 bg-white p-8 shadow-xl">
          <h1 className="font-display text-3xl text-wine-950">
            {forbidden ? 'Admissions access restricted' : 'Admissions unavailable'}
          </h1>
          <p aria-live="polite" className="mt-3 text-sm leading-6 text-stone-600" role="alert">
            {forbidden
              ? 'Only administrators and social workers can manage admission applications.'
              : pageError}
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
      <main className="grid min-h-screen place-items-center bg-[#fff4f3] px-4">
        <p className="text-sm text-red-800" role="alert">
          The staff session could not be restored. Please sign in again.
        </p>
      </main>
    )
  }

  const inProgressCount = admissions.filter((admission) => admission.status === 'in_progress').length
  const closedCount = admissions.length - inProgressCount

  return (
    <>
      <MisLayout
        activeItem="admissions"
        breadcrumbs={['Business Operations', 'Resident Management', 'Admissions']}
        onSignOut={() => void handleSignOut()}
        session={session}
      >
        <section className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">
                Resident management
              </p>
              <h1 className="mt-1 text-2xl font-bold text-ink">Admissions</h1>
              <p className="mt-1 max-w-3xl text-sm text-stone-600">
                Record referrals and keep track of applications under social-worker review. Health
                assessments, identity registration, and admission decisions are handled in later
                workflow steps.
              </p>
            </div>
            <button
              className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white transition hover:bg-[#5e0025]"
              onClick={() => {
                setDialogError('')
                setFormTarget(null)
              }}
              type="button"
            >
              <Plus aria-hidden="true" size={16} />
              New admission
            </button>
          </div>

          {pageError && (
            <p
              aria-live="polite"
              className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800"
              role="alert"
            >
              {pageError}
            </p>
          )}
          {notice && (
            <p
              aria-live="polite"
              className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
              role="status"
            >
              {notice}
            </p>
          )}

          <div className="border-b border-[#ead6dc]">
            <div
              aria-label="Admission application status"
              className="flex gap-5"
              role="tablist"
            >
              <button
                aria-selected={tab === 'in_progress'}
                aria-controls="admissions-list-panel"
                className={`border-b-2 px-1 py-3 text-sm font-semibold ${
                  tab === 'in_progress'
                    ? 'border-[#78002f] text-[#78002f]'
                    : 'border-transparent text-stone-500 hover:text-stone-800'
                }`}
                id="admissions-in-progress-tab"
                onClick={() => setTab('in_progress')}
                role="tab"
                type="button"
              >
                In progress <span className="ml-1 text-xs">{inProgressCount}</span>
              </button>
              <button
                aria-selected={tab === 'closed'}
                aria-controls="admissions-list-panel"
                className={`border-b-2 px-1 py-3 text-sm font-semibold ${
                  tab === 'closed'
                    ? 'border-[#78002f] text-[#78002f]'
                    : 'border-transparent text-stone-500 hover:text-stone-800'
                }`}
                id="admissions-closed-tab"
                onClick={() => setTab('closed')}
                role="tab"
                type="button"
              >
                Declined or withdrawn <span className="ml-1 text-xs">{closedCount}</span>
              </button>
            </div>
          </div>

          <div
            aria-labelledby={`admissions-${tab === 'in_progress' ? 'in-progress' : 'closed'}-tab`}
            className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white"
            id="admissions-list-panel"
            role="tabpanel"
          >
            {visibleAdmissions.length === 0 ? (
              <div className="px-5 py-14 text-center">
                <ClipboardPlus aria-hidden="true" className="mx-auto text-wine-800" size={30} />
                <p className="mt-3 font-semibold text-ink">
                  {tab === 'in_progress' ? 'No applications in progress' : 'No closed applications'}
                </p>
                <p className="mt-2 text-sm text-stone-600">
                  {tab === 'in_progress'
                    ? 'Start an application when a new referral is received.'
                    : 'Declined and withdrawn referrals will appear here.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] text-left text-sm">
                  <thead className="bg-[#fff9f9] text-xs text-stone-600">
                    <tr>
                      <th className="px-3 py-3 font-semibold">Applicant</th>
                      <th className="px-3 py-3 font-semibold">Admission no.</th>
                      <th className="px-3 py-3 font-semibold">Referral date</th>
                      <th className="px-3 py-3 font-semibold">Referral source</th>
                      <th className="px-3 py-3 font-semibold">
                        {tab === 'in_progress' ? 'Waiting on' : 'Status'}
                      </th>
                      <th className="px-3 py-3 font-semibold">
                        {tab === 'in_progress' ? 'Days open' : 'Days to close'}
                      </th>
                      {tab === 'in_progress' && <th className="px-3 py-3 font-semibold">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f2e3e3]">
                    {visibleAdmissions.map((admission) => (
                      <tr className="align-middle hover:bg-[#fffafa]" key={admission.id}>
                        <td className="px-3 py-3">
                          <p className="font-semibold text-ink">{admission.applicantName}</p>
                          <p className="mt-1 text-xs text-stone-500">
                            {labelFor(nameStatuses, admission.nameStatus)}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-stone-700">{admission.admissionNumber}</td>
                        <td className="px-3 py-3 text-stone-700">{displayDate(admission.referralDate)}</td>
                        <td className="px-3 py-3 text-stone-700">
                          {labelFor(referralSources, admission.referralSource)}
                        </td>
                        <td className="px-3 py-3">
                          {admission.status === 'in_progress' ? (
                            <span className="rounded-full bg-[#f7e8ee] px-2.5 py-1 text-xs font-semibold text-[#8a1646]">
                              Social worker review
                            </span>
                          ) : (
                            <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-semibold capitalize text-stone-700">
                              {admission.status}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-stone-700">
                          {daysBetween(admission.referralDate, admission.closedAt, today)}
                        </td>
                        {tab === 'in_progress' && (
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-2">
                              <button
                                className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[#dfcccc] px-3 text-xs font-semibold text-stone-700 hover:bg-stone-50"
                                onClick={() => {
                                  setDialogError('')
                                  setFormTarget(admission)
                                }}
                                type="button"
                              >
                                <Pencil aria-hidden="true" size={14} />
                                Continue
                              </button>
                              <button
                                className="min-h-8 rounded-md px-2 text-xs font-semibold text-stone-500 hover:bg-stone-100"
                                onClick={() => setPendingClosure(admission)}
                                type="button"
                              >
                                Close
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </MisLayout>

      {formTarget !== undefined && (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-wine-950/50 p-4">
          <section
            aria-labelledby="admission-form-title"
            aria-modal="true"
            className="my-auto w-full max-w-2xl rounded-3xl bg-white p-6 shadow-2xl sm:p-8"
            role="dialog"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-2xl text-wine-950" id="admission-form-title">
                  {formTarget ? 'Continue application' : 'Start an admission application'}
                </h2>
                <p className="mt-2 text-sm leading-5 text-stone-600">
                  Admission numbers are assigned automatically. This records the referral only.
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

            <form className="mt-6 grid gap-4 sm:grid-cols-2" onSubmit={handleSaveAdmission}>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Applicant name
                <input
                  autoComplete="off"
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.applicantName ?? ''}
                  maxLength={160}
                  minLength={2}
                  name="applicantName"
                  required
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Name status
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.nameStatus ?? 'known'}
                  name="nameStatus"
                >
                  {nameStatuses.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Sex
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.sex ?? 'unknown'}
                  name="sex"
                >
                  {sexOptions.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Referral source
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.referralSource ?? ''}
                  name="referralSource"
                  required
                >
                  <option disabled value="">
                    Choose a source
                  </option>
                  {referralSources.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Referred by
                <input
                  autoComplete="off"
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.referredBy ?? ''}
                  maxLength={160}
                  name="referredBy"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Referral date
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.referralDate ?? todayDateValue}
                  max={todayDateValue}
                  name="referralDate"
                  required
                  type="date"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink sm:col-span-2">
                Reason for referral
                <textarea
                  className="min-h-24 rounded-xl border border-stone-300 px-3 py-2 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.reason ?? ''}
                  maxLength={2000}
                  minLength={5}
                  name="reason"
                  required
                />
              </label>
              <div className="flex justify-end gap-3 border-t border-stone-100 pt-4 sm:col-span-2">
                <button
                  className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold text-stone-700 hover:bg-stone-50"
                  onClick={() => setFormTarget(undefined)}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white hover:bg-[#5e0025] disabled:cursor-not-allowed disabled:opacity-60"
                  disabled={isSaving}
                  type="submit"
                >
                  {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />}
                  {formTarget ? 'Save referral' : 'Create application'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {pendingClosure && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-wine-950/50 p-4">
          <section
            aria-labelledby="close-admission-title"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
            role="alertdialog"
          >
            <h2 className="font-display text-xl text-wine-950" id="close-admission-title">
              Close this application?
            </h2>
            <p className="mt-2 text-sm leading-6 text-stone-600">
              Choose whether the referral was declined or withdrawn. This can’t be reopened from
              this intake screen.
            </p>
            <p className="mt-3 font-semibold text-ink">            {pendingClosure.applicantName}</p>
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button
                className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold text-stone-700 hover:bg-stone-50"
                disabled={isClosing}
                onClick={() => setPendingClosure(null)}
                type="button"
              >
                Cancel
              </button>
              <button
                className="min-h-10 rounded-md border border-red-300 px-4 text-sm font-semibold text-red-800 hover:bg-red-50 disabled:opacity-60"
                disabled={isClosing}
                onClick={() => void handleCloseAdmission('withdrawn')}
                type="button"
              >
                Withdraw
              </button>
              <button
                className="min-h-10 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white hover:bg-[#5e0025] disabled:opacity-60"
                disabled={isClosing}
                onClick={() => void handleCloseAdmission('declined')}
                type="button"
              >
                Decline
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  )
}
