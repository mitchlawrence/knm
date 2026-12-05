import { ArrowRight, BedDouble, ClipboardCheck, HeartPulse, UsersRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { getStaffPermissions, restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../../mis/components/mis-layout'
import MisPageLoading from '../../mis/components/mis-page-loading'
import { DonutChart } from '../../mis/components/data-visualizations'
import {
  getResidentManagementOverview,
  type ResidentManagementOverview,
} from '../resident-workflow-api'

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'

function displayDate(value: string | null) {
  if (!value) return 'Not recorded'
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

const careLevels = [
  { key: 'independent', label: 'Independent', color: '#e8a7b9' },
  { key: 'needs_assistance', label: 'Needs assistance', color: '#c76d88' },
  { key: 'wheelchair', label: 'Wheelchair', color: '#94324f' },
  { key: 'bedridden', label: 'Bedridden', color: '#4d1027' },
] as const

export default function ResidentManagementOverviewPage() {
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [permissions, setPermissions] = useState<string[]>([])
  const [overview, setOverview] = useState<ResidentManagementOverview | null>(null)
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
        const grantedPermissions = await getStaffPermissions()
        if (!grantedPermissions.includes('residents.view')) {
          setPageState('forbidden')
          return
        }

        const result = await getResidentManagementOverview()
        if (active) {
          setSession(restoredSession)
          setPermissions(grantedPermissions)
          setOverview(result)
          setPageState('ready')
        }
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'The overview could not be loaded.')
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

  if (pageState === 'loading') {
    return <MisPageLoading activeItem="overview" breadcrumbs={['Business Operations', 'Resident Management', 'Overview']} label="Loading resident overview" onSignOut={() => void handleSignOut()} session={session} />
  }

  if (pageState !== 'ready' || !session || !overview) {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4">
        <section className="max-w-md rounded-xl border border-rose-200 bg-white p-7">
          <h1 className="text-xl font-bold text-wine-950">
            {pageState === 'forbidden' ? 'Overview access restricted' : 'Overview unavailable'}
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            {pageState === 'forbidden' ? 'Your assigned permissions do not include resident overview access.' : error}
          </p>
          <a className="mt-5 inline-flex items-center gap-2 font-semibold text-wine-900" href="/mis">
            Return to dashboard <ArrowRight size={16} />
          </a>
        </section>
      </main>
    )
  }

  const stats = [
    { label: 'Active residents', value: overview.stats.activeResidents, icon: UsersRound, href: '/mis/residents/list' },
    { label: 'Pending admissions', value: overview.stats.pendingAdmissions, icon: ClipboardCheck, href: '/mis/admissions' },
    { label: 'Health checks due', value: overview.stats.healthAssessmentsDue, icon: HeartPulse, href: '/mis/health' },
    { label: 'Discharged residents', value: overview.stats.dischargedResidents, icon: BedDouble, href: '/mis/residents/list?status=discharged' },
  ].filter(({ label }) =>
    label !== 'Pending admissions' || permissions.includes('admissions.view'),
  ).filter(({ label }) =>
    label !== 'Health checks due' || permissions.includes('health.view'),
  )
  const careLevelTotal = overview.careLevelDistribution.reduce(
    (total, level) => total + level.residentCount,
    0,
  )

  return (
    <MisLayout
      activeItem="overview"
      breadcrumbs={['Business Operations', 'Resident Management', 'Overview']}
      onSignOut={() => void handleSignOut()}
      session={session}
    >
      <section className="space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">Resident management</p>
            <h1 className="mt-1 text-2xl font-bold text-ink">Overview</h1>
            <p className="mt-1 text-sm text-stone-600">Review resident status, care levels, and operational summaries available to your role.</p>
          </div>
          <div className="flex gap-2">
            <a className="inline-flex min-h-9 items-center rounded-md border border-[#dfcccc] px-3 text-sm font-semibold text-wine-900" href="/mis/residents/list">Residents</a>
            {permissions.includes('admissions.view') && <a className="inline-flex min-h-9 items-center rounded-md bg-[#78002f] px-3 text-sm font-semibold text-white" href="/mis/admissions">Admissions</a>}
          </div>
        </header>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {stats.map(({ label, value, icon: Icon, href }) => (
            <a className="rounded-lg border border-[#f1dddd] bg-white p-4 transition hover:border-[#c89aa9]" href={href} key={label}>
              <div className="flex items-start justify-between gap-3">
                <p className="text-sm font-medium text-stone-600">{label}</p>
                <Icon aria-hidden="true" className="text-[#9b1850]" size={18} />
              </div>
              <p className="mt-3 text-3xl font-bold text-ink">{value}</p>
            </a>
          ))}
        </div>

        <DonutChart
          description={`${careLevelTotal} active ${careLevelTotal === 1 ? 'resident' : 'residents'} by recorded care level.`}
          items={careLevels.map((level) => ({
            label: level.label,
            value:
              overview.careLevelDistribution.find((entry) => entry.careLevel === level.key)
                ?.residentCount ?? 0,
            color: level.color,
          }))}
          title="Resident care levels"
        />

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1.35fr)_minmax(300px,0.85fr)]">
          {permissions.includes('admissions.view') && <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
            <div className="flex items-center justify-between border-b border-[#f1dddd] px-4 py-3">
              <h2 className="font-bold text-ink">Recently admitted residents</h2>
              <a className="text-xs font-semibold text-wine-900 hover:underline" href="/mis/residents/list">View residents</a>
            </div>
            {overview.recentAdmissions.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-stone-600">No resident admissions have been completed yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[560px] text-left text-sm">
                  <thead className="bg-[#fff9f9] text-xs text-stone-600">
                    <tr><th className="px-4 py-3 font-semibold">Resident</th><th className="px-4 py-3 font-semibold">Admission date</th>{permissions.includes('rooms.view') && <th className="px-4 py-3 font-semibold">Room</th>}</tr>
                  </thead>
                  <tbody className="divide-y divide-[#f2e3e3]">
                    {overview.recentAdmissions.map((resident) => (
                      <tr className="hover:bg-[#fffafa]" key={resident.id}>
                        <td className="px-4 py-3">
                          <a className="font-semibold text-wine-900 hover:underline" href={`/mis/residents/${encodeURIComponent(resident.id)}`}>{resident.fullName}</a>
                          <p className="mt-1 text-xs text-stone-500">{resident.residentNumber}</p>
                        </td>
                        <td className="px-4 py-3 text-stone-700">{displayDate(resident.admittedAt)}</td>
                        {permissions.includes('rooms.view') && <td className="px-4 py-3 text-stone-700">{resident.roomCode ?? 'Not assigned'}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>}

          {permissions.includes('rooms.view') && <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
            <div className="flex items-center justify-between border-b border-[#f1dddd] px-4 py-3">
              <h2 className="font-bold text-ink">Room occupancy</h2>
              <a className="text-xs font-semibold text-wine-900 hover:underline" href="/mis/rooms">Room management</a>
            </div>
            {overview.roomOccupancy.length === 0 ? (
              <p className="px-4 py-10 text-center text-sm text-stone-600">No active rooms are registered.</p>
            ) : (
              <ul className="divide-y divide-[#f2e3e3]">
                {overview.roomOccupancy.map((room) => (
                  <li className="px-4 py-3" key={room.id}>
                    <div className="flex items-center justify-between gap-3">
                      <div><p className="font-semibold text-ink">{room.roomCode}</p><p className="text-xs text-stone-500">{room.location}</p></div>
                      <p className="text-sm font-semibold text-stone-700">{room.occupied}/{room.capacity}</p>
                    </div>
                    <div aria-label={`${room.available} beds available`} className="mt-2 h-1.5 overflow-hidden rounded-full bg-stone-100">
                      <div className="h-full rounded-full bg-[#9b1850]" style={{ width: `${Math.min(100, (room.occupied / room.capacity) * 100)}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>}
        </div>

        {permissions.includes('health.view') && <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
          <div className="flex items-center justify-between border-b border-[#f1dddd] px-4 py-3">
            <div><h2 className="font-bold text-ink">Health assessments due</h2><p className="mt-1 text-xs text-stone-500">No assessment in the last 30 days</p></div>
            <a className="text-xs font-semibold text-wine-900 hover:underline" href="/mis/health">Open health records</a>
          </div>
          {overview.healthDue.length === 0 ? (
            <p className="px-4 py-8 text-sm text-stone-600">No health assessments are currently due.</p>
          ) : (
            <ul className="grid gap-px bg-[#f2e3e3] sm:grid-cols-2 xl:grid-cols-3">
              {overview.healthDue.map((resident) => (
                <li className="bg-white px-4 py-3" key={resident.id}>
                  <a className="font-semibold text-wine-900 hover:underline" href={`/mis/residents/${encodeURIComponent(resident.id)}`}>{resident.fullName}</a>
                  <p className="mt-1 text-xs text-stone-500">{resident.residentNumber} · Last assessment: {displayDate(resident.lastAssessmentAt)}</p>
                </li>
              ))}
            </ul>
          )}
        </section>}
      </section>
    </MisLayout>
  )
}
