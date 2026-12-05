import { ArrowLeft, ClipboardCheck, HeartPulse, Pill, ShieldAlert } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { getStaffPermissions, restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../../mis/components/mis-layout'
import MisPageLoading from '../../mis/components/mis-page-loading'
import { getHealthRecords, type HealthRecordsRegister } from '../resident-workflow-api'

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'
type HealthTab = 'residents' | 'pending'

function displayDate(value: string | null) {
  if (!value) return 'Not recorded'
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

export default function HealthRecordsPage() {
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [register, setRegister] = useState<HealthRecordsRegister | null>(null)
  const [tab, setTab] = useState<HealthTab>(
    new URLSearchParams(window.location.search).get('tab') === 'pending' ? 'pending' : 'residents',
  )
  const [search, setSearch] = useState('')
  const [dueOnly, setDueOnly] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true

    async function initialize() {
      try {
        const restoredSession = await restoreAuthSession()
        if (!active) return
        if (!restoredSession) {
          window.location.replace('/mis/login')
          return
        }
        if (restoredSession.context !== 'mis') {
          window.location.replace(`/${restoredSession.context}`)
          return
        }
        const permissions = await getStaffPermissions()
        if (!permissions.includes('health.view')) {
          setPageState('forbidden')
          return
        }

        const result = await getHealthRecords()
        if (active) {
          setSession(restoredSession)
          setRegister(result)
          setPageState('ready')
        }
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Health records could not be loaded.')
          setPageState('error')
        }
      }
    }

    void initialize()
    return () => {
      active = false
    }
  }, [])

  async function handleSignOut() {
    try {
      await signOut()
      window.location.replace('/mis/login')
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : 'We could not end your session.')
    }
  }

  function selectTab(nextTab: HealthTab) {
    setTab(nextTab)
    const url = new URL(window.location.href)
    if (nextTab === 'pending') url.searchParams.set('tab', 'pending')
    else url.searchParams.delete('tab')
    window.history.replaceState(null, '', `${url.pathname}${url.search}`)
  }

  const filteredResidents = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    return (register?.residents ?? []).filter((resident) => {
      const matchesSearch =
        !query ||
        resident.fullName.toLocaleLowerCase().includes(query) ||
        resident.residentNumber.toLocaleLowerCase().includes(query)
      return matchesSearch && (!dueOnly || resident.assessmentDue)
    })
  }, [register, search, dueOnly])

  if (pageState === 'loading') {
    return <MisPageLoading activeItem="health-records" breadcrumbs={['Business Operations', 'Health Records']} label="Loading health records" onSignOut={() => void handleSignOut()} session={session} />
  }

  if (pageState !== 'ready' || !session || !register) {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4">
        <section className="max-w-md rounded-xl border border-rose-200 bg-white p-7">
          <h1 className="text-xl font-bold text-wine-950">
            {pageState === 'forbidden' ? 'Health records access restricted' : 'Health records unavailable'}
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            {pageState === 'forbidden' ? 'Your assigned permissions do not include health-record access.' : error}
          </p>
          <a className="mt-5 inline-flex items-center gap-2 font-semibold text-wine-900" href="/mis">
            <ArrowLeft size={16} /> Return to dashboard
          </a>
        </section>
      </main>
    )
  }

  const stats = [
    { label: 'Active residents', value: register.stats.activeResidents, icon: HeartPulse },
    { label: 'Assessments due', value: register.stats.assessmentsDue, icon: ClipboardCheck },
    { label: 'Active prescriptions', value: register.stats.activePrescriptions, icon: Pill },
    { label: 'Residents with allergies', value: register.stats.residentsWithAllergies, icon: ShieldAlert },
  ]

  return (
    <MisLayout
      activeItem="health-records"
      breadcrumbs={['Business Operations', 'Resident Management', 'Health Records']}
      onSignOut={() => void handleSignOut()}
      session={session}
    >
      <section className="space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">Resident management</p>
            <h1 className="mt-1 text-2xl font-bold text-ink">Health Records</h1>
            <p className="mt-1 text-sm text-stone-600">Resident assessments, active medication, allergies, and admission checks.</p>
          </div>
          {tab === 'pending' && <a className="text-sm font-semibold text-wine-900 hover:underline" href="/mis/admissions">Open admissions</a>}
        </header>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map(({ label, value, icon: Icon }) => (
            <article className="rounded-lg border border-[#f1dddd] bg-white p-4" key={label}>
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-medium text-stone-600">{label}</p>
                <Icon aria-hidden="true" className="text-[#9b1850]" size={18} />
              </div>
              <p className="mt-3 text-3xl font-bold text-ink">{value}</p>
            </article>
          ))}
        </div>

        <div className="border-b border-[#ead6dc]">
          <div aria-label="Health record views" className="flex gap-5" role="tablist">
            <button
              aria-controls="health-register-panel"
              aria-selected={tab === 'residents'}
              className={`border-b-2 px-1 py-3 text-sm font-semibold ${tab === 'residents' ? 'border-[#78002f] text-[#78002f]' : 'border-transparent text-stone-500 hover:text-stone-800'}`}
              onClick={() => selectTab('residents')}
              role="tab"
              type="button"
            >
              Residents <span className="ml-1 text-xs">{register.residents.length}</span>
            </button>
            <button
              aria-controls="health-register-panel"
              aria-selected={tab === 'pending'}
              className={`border-b-2 px-1 py-3 text-sm font-semibold ${tab === 'pending' ? 'border-[#78002f] text-[#78002f]' : 'border-transparent text-stone-500 hover:text-stone-800'}`}
              onClick={() => selectTab('pending')}
              role="tab"
              type="button"
            >
              Pending admission checks <span className="ml-1 text-xs">{register.pendingAdmissionChecks.length}</span>
            </button>
          </div>
        </div>

        {tab === 'residents' ? (
          <section aria-label="Resident health register" className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f1dddd] p-3">
              <input
                aria-label="Search resident health records"
                className="min-h-10 w-full rounded-md border border-[#e6d1d1] px-3 text-sm sm:max-w-sm"
                onChange={(event) => setSearch(event.currentTarget.value)}
                placeholder="Search name or resident number"
                type="search"
                value={search}
              />
              <label className="flex items-center gap-2 text-sm text-stone-700">
                <input checked={dueOnly} onChange={(event) => setDueOnly(event.currentTarget.checked)} type="checkbox" />
                Assessments due only
              </label>
            </div>
            {filteredResidents.length === 0 ? (
              <p className="px-5 py-12 text-center text-sm text-stone-600">
                {register.residents.length === 0 ? 'No resident health records yet.' : 'No health records match these filters.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1050px] text-left text-sm">
                  <thead className="bg-[#fff9f9] text-xs text-stone-600">
                    <tr>
                      <th className="px-3 py-3 font-semibold">Resident</th>
                      <th className="px-3 py-3 font-semibold">Last assessment</th>
                      <th className="px-3 py-3 font-semibold">Blood pressure</th>
                      <th className="px-3 py-3 font-semibold">Allergies</th>
                      <th className="px-3 py-3 font-semibold">Current medications</th>
                      <th className="px-3 py-3 font-semibold">Active medicines</th>
                      <th className="px-3 py-3 font-semibold">Review</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f2e3e3]">
                    {filteredResidents.map((resident) => (
                      <tr className="align-top hover:bg-[#fffafa]" key={resident.id}>
                        <td className="px-3 py-3">
                          <a className="font-semibold text-wine-900 hover:underline" href={`/mis/residents/${encodeURIComponent(resident.id)}`}>{resident.fullName}</a>
                          <p className="mt-1 text-xs text-stone-500">{resident.residentNumber} · {resident.status}</p>
                        </td>
                        <td className="px-3 py-3 text-stone-700">{displayDate(resident.lastAssessmentAt)}</td>
                        <td className="px-3 py-3 text-stone-700">{resident.bloodPressure ?? 'Not recorded'}</td>
                        <td className="max-w-48 px-3 py-3 text-stone-700">{resident.allergies || 'None recorded'}</td>
                        <td className="max-w-56 px-3 py-3 text-stone-700">{resident.currentMedications || 'Not recorded'}</td>
                        <td className="px-3 py-3 text-stone-700">{resident.activePrescriptions}</td>
                        <td className="px-3 py-3">
                          <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${resident.assessmentDue ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-800'}`}>
                            {resident.assessmentDue ? 'Due' : 'Current'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        ) : (
          <section aria-label="Pending admission health checks" className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
            {register.pendingAdmissionChecks.length === 0 ? (
              <p className="px-5 py-12 text-center text-sm text-stone-600">No admission health checks are waiting for a nurse.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="bg-[#fff9f9] text-xs text-stone-600">
                    <tr><th className="px-4 py-3 font-semibold">Applicant</th><th className="px-4 py-3 font-semibold">Admission no.</th><th className="px-4 py-3 font-semibold">Referral date</th><th className="px-4 py-3 font-semibold">Referred by</th><th className="px-4 py-3 font-semibold">Action</th></tr>
                  </thead>
                  <tbody className="divide-y divide-[#f2e3e3]">
                    {register.pendingAdmissionChecks.map((admission) => (
                      <tr className="hover:bg-[#fffafa]" key={admission.admissionId}>
                        <td className="px-4 py-3 font-semibold text-ink">{admission.applicantName}</td>
                        <td className="px-4 py-3 text-stone-700">{admission.admissionNumber}</td>
                        <td className="px-4 py-3 text-stone-700">{displayDate(admission.referralDate)}</td>
                        <td className="px-4 py-3 text-stone-700">{admission.assignedWorker}</td>
                        <td className="px-4 py-3"><a className="inline-flex min-h-8 items-center gap-2 rounded-md bg-[#78002f] px-3 text-xs font-semibold text-white" href={`/mis/admissions/${encodeURIComponent(admission.admissionId)}`}>Complete assessment</a></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}
      </section>
    </MisLayout>
  )
}
