import { ArrowLeft, LoaderCircle, Pencil, Plus, Search, UserRound } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../../mis/components/mis-layout'
import {
  createResident,
  listResidents,
  updateResident,
  type ResidentCareLevel,
  type ResidentCaseType,
  type ResidentInput,
  type ResidentNameStatus,
  type ResidentRecord,
  type ResidentSex,
} from '../api'

const caseTypes: Array<{ key: ResidentCaseType; label: string }> = [
  { key: 'abandoned', label: 'Abandoned' },
  { key: 'neglected', label: 'Neglected' },
  { key: 'homeless', label: 'Homeless' },
  { key: 'found_wandering', label: 'Found wandering' },
  { key: 'indigent', label: 'Indigent' },
  { key: 'family_referred', label: 'Family-referred' },
]

const careLevels: Array<{ key: ResidentCareLevel; label: string }> = [
  { key: 'independent', label: 'Independent' },
  { key: 'needs_assistance', label: 'Needs assistance' },
  { key: 'wheelchair', label: 'Wheelchair' },
  { key: 'bedridden', label: 'Bedridden' },
]

const nameStatuses: Array<{ key: ResidentNameStatus; label: string }> = [
  { key: 'known', label: 'Known name' },
  { key: 'assigned', label: 'Assigned name' },
  { key: 'unknown', label: 'Unknown name' },
]

const sexOptions: Array<{ key: ResidentSex; label: string }> = [
  { key: 'unknown', label: 'Unknown' },
  { key: 'female', label: 'Female' },
  { key: 'male', label: 'Male' },
]

const latestAllowedBirthDate = new Date().toISOString().slice(0, 10)

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'

function labelFor<T extends string>(options: Array<{ key: T; label: string }>, key: T) {
  return options.find((option) => option.key === key)?.label ?? key
}

function selectedOption<T extends string>(
  options: Array<{ key: T; label: string }>,
  value: FormDataEntryValue | null,
) {
  return options.find((option) => option.key === value)?.key
}

function calculateAge(birthDate: string | null) {
  if (!birthDate) {
    return null
  }

  const [year, month, day] = birthDate.split('-').map(Number)
  const today = new Date()
  let age = today.getFullYear() - year

  if (
    today.getMonth() + 1 < month ||
    (today.getMonth() + 1 === month && today.getDate() < day)
  ) {
    age -= 1
  }

  return age
}

function displayDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

export default function ResidentManagementPage() {
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [residents, setResidents] = useState<ResidentRecord[]>([])
  const [search, setSearch] = useState('')
  const [caseFilter, setCaseFilter] = useState<ResidentCaseType | 'all'>('all')
  const [careFilter, setCareFilter] = useState<ResidentCareLevel | 'all'>('all')
  const [pageError, setPageError] = useState('')
  const [dialogError, setDialogError] = useState('')
  const [notice, setNotice] = useState('')
  const [formTarget, setFormTarget] = useState<ResidentRecord | null | undefined>(undefined)
  const [isSaving, setIsSaving] = useState(false)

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

        const records = await listResidents()

        if (active) {
          setResidents(records)
          setPageState('ready')
        }
      } catch (error) {
        if (active) {
          setPageError(
            error instanceof Error ? error.message : 'Resident records could not be loaded.',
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

  const filteredResidents = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()

    return residents.filter(
      (resident) => {
        const matchesSearch =
          !query ||
          resident.fullName.toLocaleLowerCase().includes(query) ||
          resident.residentNumber.toLocaleLowerCase().includes(query)

        return (
          matchesSearch &&
          (caseFilter === 'all' || resident.caseType === caseFilter) &&
          (careFilter === 'all' || resident.careLevel === careFilter)
        )
      },
    )
  }, [residents, search, caseFilter, careFilter])

  async function reloadResidents() {
    setResidents(await listResidents())
  }

  async function handleSignOut() {
    try {
      await signOut()
      window.location.replace('/mis/login')
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'We could not end your session.')
    }
  }

  async function handleSaveResident(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setDialogError('')
    setPageError('')
    setNotice('')
    setIsSaving(true)

    const formData = new FormData(event.currentTarget)
    const nameStatus = selectedOption(nameStatuses, formData.get('nameStatus'))
    const sex = selectedOption(sexOptions, formData.get('sex'))
    const caseType = selectedOption(caseTypes, formData.get('caseType'))
    const careLevel = selectedOption(careLevels, formData.get('careLevel'))
    const birthDate = String(formData.get('birthDate') ?? '') || null
    const birthDateEstimated = formData.get('birthDateEstimated') === 'on'

    if (!nameStatus || !sex || !caseType || !careLevel) {
      setDialogError('Choose a valid value for each resident category.')
      setIsSaving(false)
      return
    }

    if (birthDateEstimated && !birthDate) {
      setDialogError('Enter the estimated birth date or clear the estimated-date option.')
      setIsSaving(false)
      return
    }

    const input: ResidentInput = {
      fullName: String(formData.get('fullName') ?? ''),
      nameStatus,
      sex,
      birthDate,
      birthDateEstimated,
      caseType,
      careLevel,
    }

    try {
      if (formTarget) {
        await updateResident(formTarget.id, input)
        setNotice('Resident profile updated.')
      } else {
        await createResident(input)
        setNotice('Resident profile created.')
      }

      await reloadResidents()
      setFormTarget(undefined)
    } catch (error) {
      setDialogError(
        error instanceof Error ? error.message : 'The resident profile could not be saved.',
      )
    } finally {
      setIsSaving(false)
    }
  }

  if (pageState === 'loading') {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50">
        <div className="flex items-center gap-3 text-sm font-medium text-wine-900">
          <LoaderCircle aria-hidden="true" className="animate-spin" size={20} />
          Loading resident records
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
            {forbidden ? 'Resident records access restricted' : 'Resident records unavailable'}
          </h1>
          <p aria-live="polite" className="mt-3 text-sm leading-6 text-stone-600" role="alert">
            {forbidden
              ? 'Only administrators and social workers can access resident profiles.'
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

  const isEditing = Boolean(formTarget)

  return (
    <>
      <MisLayout
        activeItem="residents"
        breadcrumbs={['Business Operations', 'Resident Management', 'Residents']}
        onSignOut={() => void handleSignOut()}
        session={session}
      >
        <section className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">
                Resident management
              </p>
              <h1 className="mt-1 text-2xl font-bold text-ink">Residents</h1>
              <p className="mt-1 max-w-2xl text-sm text-stone-600">
                Search resident records by name or assigned resident number, and filter by case or care level.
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
              New resident
            </button>
          </div>

          {pageError && (
            <p aria-live="polite" className="mt-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
              {pageError}
            </p>
          )}
          {notice && (
            <p aria-live="polite" className="mt-6 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">
              {notice}
            </p>
          )}

          <div className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
            <div className="flex flex-wrap items-center gap-2 border-b border-[#f1dddd] p-3">
              <label className="relative block w-full sm:max-w-sm">
                <span className="sr-only">Search residents</span>
                <Search
                  aria-hidden="true"
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400"
                  size={17}
                />
                <input
                  className="min-h-11 w-full rounded-xl border border-stone-300 bg-white pl-10 pr-3 text-sm outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  onChange={(event) => setSearch(event.currentTarget.value)}
                  placeholder="Search name or resident number"
                  type="search"
                  value={search}
                />
              </label>
              <label>
                <span className="sr-only">Filter by case type</span>
                <select
                  className="min-h-10 rounded-md border border-[#e6d1d1] bg-white px-3 text-sm text-stone-700 outline-none focus:border-[#9b1850]"
                  onChange={(event) => {
                    const value = event.currentTarget.value
                    setCaseFilter(value === 'all' ? 'all' : selectedOption(caseTypes, value) ?? 'all')
                  }}
                  value={caseFilter}
                >
                  <option value="all">All case types</option>
                  {caseTypes.map((caseType) => (
                    <option key={caseType.key} value={caseType.key}>
                      {caseType.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <span className="sr-only">Filter by care level</span>
                <select
                  className="min-h-10 rounded-md border border-[#e6d1d1] bg-white px-3 text-sm text-stone-700 outline-none focus:border-[#9b1850]"
                  onChange={(event) => {
                    const value = event.currentTarget.value
                    setCareFilter(value === 'all' ? 'all' : selectedOption(careLevels, value) ?? 'all')
                  }}
                  value={careFilter}
                >
                  <option value="all">All care levels</option>
                  {careLevels.map((careLevel) => (
                    <option key={careLevel.key} value={careLevel.key}>
                      {careLevel.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {filteredResidents.length === 0 ? (
              <div className="px-5 py-14 text-center">
                <UserRound aria-hidden="true" className="mx-auto text-wine-800" size={30} />
                <p className="mt-3 font-semibold text-ink">
                  {residents.length === 0 ? 'No resident profiles yet' : 'No matching residents'}
                </p>
                <p className="mt-2 text-sm text-stone-600">
                  {residents.length === 0
                    ? 'Add a resident profile to begin building the directory.'
                    : 'Try a different name or resident number.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[920px] text-left text-sm">
                  <thead className="bg-[#fff9f9] text-xs text-stone-600">
                    <tr>
                      <th className="px-3 py-3 font-semibold">Resident</th>
                      <th className="px-3 py-3 font-semibold">Age · sex</th>
                      <th className="px-3 py-3 font-semibold">Case type</th>
                      <th className="px-3 py-3 font-semibold">Care level</th>
                      <th className="px-3 py-3 font-semibold">Name status</th>
                      <th className="px-3 py-3 font-semibold">Updated</th>
                      <th className="px-3 py-3 font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f2e3e3]">
                    {filteredResidents.map((resident) => {
                      const age = calculateAge(resident.birthDate)

                      return (
                        <tr className="align-top hover:bg-[#fffafa]" key={resident.id}>
                          <td className="px-3 py-3.5">
                            <p className="font-semibold text-ink">{resident.fullName}</p>
                            <p className="mt-1 text-xs text-stone-500">{resident.residentNumber}</p>
                          </td>
                          <td className="px-3 py-3.5 text-stone-700">
                            {age === null
                              ? 'Age unknown'
                              : `${resident.birthDateEstimated ? '~' : ''}${age} years`}
                            <span className="text-stone-400"> · </span>
                            {labelFor(sexOptions, resident.sex)}
                          </td>
                          <td className="px-3 py-3.5 text-stone-700">
                            {labelFor(caseTypes, resident.caseType)}
                          </td>
                          <td className="px-3 py-3.5 text-stone-700">
                            {labelFor(careLevels, resident.careLevel)}
                          </td>
                          <td className="px-3 py-3.5">
                            <span className="rounded-full bg-[#f7e8ee] px-2.5 py-1 text-xs font-semibold text-[#8a1646]">
                              {labelFor(nameStatuses, resident.nameStatus)}
                            </span>
                          </td>
                          <td className="px-3 py-3.5 text-stone-600">
                            {displayDate(resident.updatedAt)}
                          </td>
                          <td className="px-3 py-3.5">
                            <button
                              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[#dfcccc] px-3 text-xs font-semibold text-stone-700 hover:bg-stone-50"
                              onClick={() => {
                                setDialogError('')
                                setFormTarget(resident)
                              }}
                              type="button"
                            >
                              <Pencil aria-hidden="true" size={14} />
                              Edit
                            </button>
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
      </MisLayout>
      {formTarget !== undefined && (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-wine-950/50 p-4">
          <section
            aria-labelledby="resident-form-title"
            aria-modal="true"
            className="my-auto w-full max-w-2xl rounded-3xl bg-white p-6 shadow-2xl sm:p-8"
            role="dialog"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="font-display text-2xl text-wine-950" id="resident-form-title">
                  {isEditing ? 'Edit resident profile' : 'Add resident profile'}
                </h2>
                <p className="mt-2 text-sm leading-5 text-stone-600">
                  Resident numbers are assigned automatically. Profiles are not deleted.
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

            <form className="mt-6 grid gap-4 sm:grid-cols-2" onSubmit={handleSaveResident}>
              <label className="grid gap-2 text-sm font-semibold text-ink sm:col-span-2">
                Resident name or assigned name
                <input
                  autoComplete="off"
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.fullName ?? ''}
                  maxLength={160}
                  minLength={2}
                  name="fullName"
                  required
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Name status
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.nameStatus ?? 'known'}
                  name="nameStatus"
                  required
                >
                  {nameStatuses.map((status) => (
                    <option key={status.key} value={status.key}>
                      {status.label}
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
                  required
                >
                  {sexOptions.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Birth date
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.birthDate ?? ''}
                  max={latestAllowedBirthDate}
                  name="birthDate"
                  type="date"
                />
              </label>
              <label className="flex min-h-11 items-center gap-2 self-end pb-2 text-sm text-stone-700">
                <input
                  defaultChecked={formTarget?.birthDateEstimated ?? false}
                  name="birthDateEstimated"
                  type="checkbox"
                />
                Birth date is estimated
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Case type
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.caseType ?? ''}
                  name="caseType"
                  required
                >
                  <option disabled value="">
                    Choose a case type
                  </option>
                  {caseTypes.map((caseType) => (
                    <option key={caseType.key} value={caseType.key}>
                      {caseType.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Care level
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.careLevel ?? ''}
                  name="careLevel"
                  required
                >
                  <option disabled value="">
                    Choose a care level
                  </option>
                  {careLevels.map((careLevel) => (
                    <option key={careLevel.key} value={careLevel.key}>
                      {careLevel.label}
                    </option>
                  ))}
                </select>
              </label>
              <div className="mt-2 flex justify-end gap-3 border-t border-rose-100 pt-5 sm:col-span-2">
                <button
                  className="min-h-11 rounded-xl border border-stone-300 px-4 text-sm font-semibold text-stone-700 hover:bg-stone-50"
                  disabled={isSaving}
                  onClick={() => setFormTarget(undefined)}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-wine-900 px-5 text-sm font-semibold text-white hover:bg-wine-950 disabled:cursor-wait disabled:opacity-70"
                  disabled={isSaving}
                  type="submit"
                >
                  {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />}
                  {isEditing ? 'Save changes' : 'Create profile'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
