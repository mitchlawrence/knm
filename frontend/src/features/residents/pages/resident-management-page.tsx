import { ArrowLeft, LoaderCircle, Pencil, Plus, Search, UserRound } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { getStaffPermissions, restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../../mis/components/mis-layout'
import MisPageLoading from '../../mis/components/mis-page-loading'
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
  { key: 'other', label: 'Other' },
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

function calculateAge(birthDate: string | null, estimatedAge: number | null) {
  if (!birthDate) {
    return estimatedAge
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

export default function ResidentManagementPage() {
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [canManageResidents, setCanManageResidents] = useState(false)
  const [residents, setResidents] = useState<ResidentRecord[]>([])
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'discharged'>(() => {
    const status = new URLSearchParams(window.location.search).get('status')
    return status === 'discharged' || status === 'all' ? status : 'active'
  })
  const [roomFilter, setRoomFilter] = useState('all')
  const [caseFilter, setCaseFilter] = useState<ResidentCaseType | 'all'>('all')
  const [careFilter, setCareFilter] = useState<ResidentCareLevel | 'all'>('all')
  const [pageError, setPageError] = useState('')
  const [dialogError, setDialogError] = useState('')
  const [notice, setNotice] = useState('')
  const [formTarget, setFormTarget] = useState<ResidentRecord | null | undefined>(undefined)
  const [selectedCaseType, setSelectedCaseType] = useState<ResidentCaseType | ''>('')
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

        const permissions = await getStaffPermissions()
        if (!permissions.includes('residents.view')) {
          setPageState('forbidden')
          return
        }
        setSession(restoredSession)
        setCanManageResidents(permissions.includes('residents.manage'))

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
          (statusFilter === 'all' || resident.status === statusFilter) &&
          (roomFilter === 'all' || (resident.roomCode ?? '') === roomFilter) &&
          (caseFilter === 'all' || resident.caseType === caseFilter) &&
          (careFilter === 'all' || resident.careLevel === careFilter)
        )
      },
    )
  }, [residents, search, statusFilter, roomFilter, caseFilter, careFilter])

  const availableRooms = [...new Set(residents.map((resident) => resident.roomCode).filter((value): value is string => Boolean(value)))].sort()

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
    if (!canManageResidents) return
    setDialogError('')
    setPageError('')
    setNotice('')
    setIsSaving(true)

    const formData = new FormData(event.currentTarget)
    const nameStatus = selectedOption(nameStatuses, formData.get('nameStatus'))
    const sex = selectedOption(sexOptions, formData.get('sex'))
    const caseType = selectedOption(caseTypes, formData.get('caseType'))
    const otherCaseTypeDetail = String(formData.get('otherCaseTypeDetail') ?? '').trim() || null
    const careLevel = selectedOption(careLevels, formData.get('careLevel'))
    const birthDate = String(formData.get('birthDate') ?? '') || null
    const birthDateEstimated = formData.get('birthDateEstimated') === 'on'
    const estimatedAgeText = String(formData.get('estimatedAge') ?? '').trim()
    const estimatedAge = estimatedAgeText ? Number(estimatedAgeText) : null
    const birthplace = String(formData.get('birthplace') ?? '').trim()
    const homeAddress = String(formData.get('homeAddress') ?? '').trim()

    if (!nameStatus || !sex || !caseType || !careLevel) {
      setDialogError('Choose a valid value for each resident category.')
      setIsSaving(false)
      return
    }

    if (
      (birthDateEstimated && !birthDate) ||
      Boolean(birthDate) === (estimatedAge !== null) ||
      (estimatedAge !== null &&
        (!Number.isInteger(estimatedAge) || estimatedAge < 1 || estimatedAge > 130))
    ) {
      setDialogError('Enter either a birth date or an estimated age between 1 and 130.')
      setIsSaving(false)
      return
    }

    if (birthplace.length < 2 || homeAddress.length < 2) {
      setDialogError("Enter the resident's birthplace and home address.")
      setIsSaving(false)
      return
    }

    if (caseType === 'other' && (!otherCaseTypeDetail || otherCaseTypeDetail.length < 2)) {
      setDialogError('Describe the case type when Other is selected.')
      setIsSaving(false)
      return
    }

    const input: ResidentInput = {
      fullName: String(formData.get('fullName') ?? ''),
      nameStatus,
      sex,
      birthDate,
      birthDateEstimated,
      estimatedAge,
      birthplace,
      homeAddress,
      contactNumber: String(formData.get('contactNumber') ?? '').trim() || null,
      emergencyContactName: String(formData.get('emergencyContactName') ?? '').trim() || null,
      emergencyContactRelationship:
        String(formData.get('emergencyContactRelationship') ?? '').trim() || null,
      emergencyContactNumber: String(formData.get('emergencyContactNumber') ?? '').trim() || null,
      caseType,
      otherCaseTypeDetail,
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
    return <MisPageLoading activeItem="residents" breadcrumbs={['Business Operations', 'Resident Management', 'Residents']} label="Loading resident records" onSignOut={() => void handleSignOut()} session={session} />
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
              ? 'Your assigned permissions do not include resident access.'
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
                Review resident details, room assignments, biometrics, and in/out status.
              </p>
            </div>
            {canManageResidents && <button
              className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white transition hover:bg-[#5e0025]"
              onClick={() => {
                setDialogError('')
                setSelectedCaseType('')
                setFormTarget(null)
              }}
              type="button"
            >
              <Plus aria-hidden="true" size={16} />
              New resident
            </button>}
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
            <div aria-label="Resident status" className="flex gap-5 border-b border-[#f1dddd] px-3" role="tablist">
              {(['active', 'discharged', 'all'] as const).map((status) => {
                const count = status === 'all' ? residents.length : residents.filter((resident) => resident.status === status).length
                return (
                  <button
                    aria-selected={statusFilter === status}
                    className={`border-b-2 px-1 py-3 text-sm font-semibold capitalize ${statusFilter === status ? 'border-[#78002f] text-[#78002f]' : 'border-transparent text-stone-500 hover:text-stone-800'}`}
                    key={status}
                    onClick={() => {
                      setStatusFilter(status)
                      const url = new URL(window.location.href)
                      if (status === 'all') url.searchParams.set('status', 'all')
                      else if (status === 'discharged') url.searchParams.set('status', 'discharged')
                      else url.searchParams.delete('status')
                      window.history.replaceState(null, '', `${url.pathname}${url.search}`)
                    }}
                    role="tab"
                    type="button"
                  >
                    {status === 'all' ? 'All residents' : status} <span className="ml-1 text-xs">{count}</span>
                  </button>
                )
              })}
            </div>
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
                <span className="sr-only">Filter by room</span>
                <select
                  className="min-h-10 rounded-md border border-[#e6d1d1] bg-white px-3 text-sm text-stone-700 outline-none focus:border-[#9b1850]"
                  onChange={(event) => setRoomFilter(event.currentTarget.value)}
                  value={roomFilter}
                >
                  <option value="all">All rooms</option>
                  <option value="">Unassigned</option>
                  {availableRooms.map((room) => <option key={room} value={room}>{room}</option>)}
                </select>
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
                    ? canManageResidents
                      ? 'Add a resident profile to begin building the directory.'
                      : 'There are no resident profiles to display.'
                    : 'Try a different name or resident number.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1080px] text-left text-sm">
                  <thead className="bg-[#fff9f9] text-xs text-stone-600">
                    <tr>
                      <th className="px-3 py-3 font-semibold">Resident</th>
                      <th className="px-3 py-3 font-semibold">Age · sex</th>
                      <th className="px-3 py-3 font-semibold">Case type</th>
                      <th className="px-3 py-3 font-semibold">Room</th>
                      <th className="px-3 py-3 font-semibold">Biometrics / QR</th>
                      <th className="px-3 py-3 font-semibold">In / out</th>
                      <th className="px-3 py-3 font-semibold">Status</th>
                      <th className="px-3 py-3 font-semibold">Profile</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f2e3e3]">
                    {filteredResidents.map((resident) => {
                      const age = calculateAge(resident.birthDate, resident.estimatedAge)

                      return (
                        <tr className="align-top hover:bg-[#fffafa]" key={resident.id}>
                          <td className="px-3 py-3.5">
                            <p className="font-semibold text-ink">{resident.fullName}</p>
                            <p className="mt-1 text-xs text-stone-500">{resident.residentNumber}</p>
                          </td>
                          <td className="px-3 py-3.5 text-stone-700">
                            {age === null
                              ? 'Age unknown'
                              : `${resident.estimatedAge !== null || resident.birthDateEstimated ? '~' : ''}${age} years`}
                            <span className="text-stone-400"> · </span>
                            {resident.sex === 'unknown'
                              ? 'Not recorded'
                              : labelFor(sexOptions, resident.sex)}
                          </td>
                          <td className="px-3 py-3.5 text-stone-700">
                            {resident.caseType === 'other' && resident.otherCaseTypeDetail
                              ? `Other: ${resident.otherCaseTypeDetail}`
                              : labelFor(caseTypes, resident.caseType)}
                          </td>
                          <td className="px-3 py-3.5">
                            {resident.roomCode ?? <span className="text-stone-500">Unassigned</span>}
                          </td>
                          <td className="px-3 py-3.5">
                            <div className="flex flex-wrap gap-1">
                              <span className={`rounded-full px-2 py-1 text-[11px] font-semibold ${resident.faceEnrolled ? 'bg-emerald-50 text-emerald-800' : 'bg-stone-100 text-stone-600'}`}>Face {resident.faceEnrolled ? 'registered' : 'not registered'}</span>
                              <span className={`rounded-full px-2 py-1 text-[11px] font-semibold ${resident.qrIssued ? 'bg-emerald-50 text-emerald-800' : 'bg-stone-100 text-stone-600'}`}>QR {resident.qrIssued ? 'issued' : 'not issued'}</span>
                            </div>
                          </td>
                          <td className="px-3 py-3.5">
                            {resident.outdoorStatus === 'out' ? (
                              <span className="rounded-full bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-900">Out</span>
                            ) : resident.outdoorStatus === 'in' ? (
                              <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">In</span>
                            ) : <span className="text-xs text-stone-500">No recent log</span>}
                          </td>
                          <td className="px-3 py-3.5">
                            <span
                              className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                                resident.status === 'active'
                                  ? 'bg-emerald-50 text-emerald-800'
                                  : 'bg-stone-100 text-stone-700'
                              }`}
                            >
                              {resident.status}
                            </span>
                          </td>
                          <td className="px-3 py-3.5">
                            <div className="flex items-center gap-2">
                              <a
                                className="inline-flex min-h-8 items-center rounded-md border border-[#dfcccc] px-3 text-xs font-semibold text-stone-700 hover:bg-stone-50"
                                href={`/mis/residents/${encodeURIComponent(resident.id)}`}
                              >
                                View profile
                              </a>
                              {canManageResidents && resident.status === 'active' && (
                                <button
                                  className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[#dfcccc] px-3 text-xs font-semibold text-stone-700 hover:bg-stone-50"
                                  onClick={() => {
                                    setDialogError('')
                                    setSelectedCaseType(resident.caseType)
                                    setFormTarget(resident)
                                  }}
                                  type="button"
                                >
                                  <Pencil aria-hidden="true" size={14} />
                                  Edit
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
      </MisLayout>
      {canManageResidents && formTarget !== undefined && (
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
                  defaultValue={
                    formTarget?.sex === 'female' || formTarget?.sex === 'male' ? formTarget.sex : ''
                  }
                  name="sex"
                  required
                >
                  <option disabled value="">
                    Choose sex
                  </option>
                  {sexOptions.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Birth date (or estimated age) *
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.birthDate ?? ''}
                  max={latestAllowedBirthDate}
                  name="birthDate"
                  type="date"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Estimated age (if birth date is unknown)
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.estimatedAge ?? ''}
                  max={130}
                  min={1}
                  name="estimatedAge"
                  type="number"
                />
                <span className="text-xs font-normal text-stone-500">Required when no birth date is available.</span>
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
                Birthplace *
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal"
                  defaultValue={formTarget?.birthplace ?? ''}
                  maxLength={160}
                  minLength={2}
                  name="birthplace"
                  required
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Contact number
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal"
                  defaultValue={formTarget?.contactNumber ?? ''}
                  maxLength={40}
                  name="contactNumber"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink sm:col-span-2">
                Home address *
                <textarea
                  className="min-h-20 rounded-xl border border-stone-300 px-3 py-2 font-normal"
                  defaultValue={formTarget?.homeAddress ?? ''}
                  maxLength={500}
                  minLength={2}
                  name="homeAddress"
                  required
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Emergency contact name
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal"
                  defaultValue={formTarget?.emergencyContactName ?? ''}
                  maxLength={160}
                  name="emergencyContactName"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Emergency contact relationship
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal"
                  defaultValue={formTarget?.emergencyContactRelationship ?? ''}
                  maxLength={120}
                  name="emergencyContactRelationship"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Emergency contact number
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal"
                  defaultValue={formTarget?.emergencyContactNumber ?? ''}
                  maxLength={40}
                  name="emergencyContactNumber"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Case type
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  onChange={(event) =>
                    setSelectedCaseType(
                      selectedOption(caseTypes, event.currentTarget.value) ?? '',
                    )
                  }
                  value={selectedCaseType}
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
              {selectedCaseType === 'other' && (
                <label className="grid gap-2 text-sm font-semibold text-ink">
                  Specify case type
                  <input
                    autoComplete="off"
                    className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                    defaultValue={formTarget?.otherCaseTypeDetail ?? ''}
                    maxLength={160}
                    minLength={2}
                    name="otherCaseTypeDetail"
                    required
                  />
                </label>
              )}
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
