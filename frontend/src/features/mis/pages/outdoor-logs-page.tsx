import { ArrowDownToLine, RefreshCw, Search } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../components/mis-layout'
import MisPageLoading from '../components/mis-page-loading'
import { PieChart } from '../components/data-visualizations'
import {
  downloadReport,
  getOutdoorPerformance,
  getOutdoorStatus,
  listOutdoorMovements,
  type OutdoorMovement,
} from '../operations-api'

type View = 'status' | 'history' | 'performance'

function dateTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
}

function methodLabel(value: string) {
  if (value === 'face') return 'Facial recognition'
  if (value === 'qr') return 'QR code'
  return 'Manual search'
}

export default function OutdoorLogsPage() {
  const [session, setSession] = useState<AuthSession | null>(null)
  const [view, setView] = useState<View>('status')
  const [outside, setOutside] = useState<Awaited<ReturnType<typeof getOutdoorStatus>>['outside']>([])
  const [recent, setRecent] = useState<OutdoorMovement[]>([])
  const [movements, setMovements] = useState<OutdoorMovement[]>([])
  const [performance, setPerformance] = useState<Awaited<ReturnType<typeof getOutdoorPerformance>> | null>(null)
  const [gracePeriod, setGracePeriod] = useState(15)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [method, setMethod] = useState('')
  const [direction, setDirection] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const loadOverview = useCallback(async () => {
    const result = await getOutdoorStatus()
    setOutside(result.outside)
    setRecent(result.recentMovements)
    setGracePeriod(result.overdueGracePeriodMinutes)
  }, [])

  const loadHistory = useCallback(async () => {
    const result = await listOutdoorMovements({
      search,
      method,
      direction,
      from,
      to,
    })
    setMovements(result)
  }, [search, method, direction, from, to])

  const loadPerformance = useCallback(async () => {
    setPerformance(await getOutdoorPerformance({ from, to }))
  }, [from, to])

  useEffect(() => {
    let active = true

    async function initialize() {
      try {
        const restoredSession = await restoreAuthSession()
        if (!restoredSession) {
          window.location.replace('/mis/login')
          return
        }
        if (restoredSession.context !== 'mis') {
          window.location.replace(`/${restoredSession.context}`)
          return
        }
        setSession(restoredSession)
        await loadOverview()
        if (active) setLoading(false)
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Outdoor movement logs are unavailable.')
          setLoading(false)
        }
      }
    }

    void initialize()
    return () => {
      active = false
    }
  }, [loadOverview])

  useEffect(() => {
    if (loading || view === 'status') return
    let active = true

    async function loadSelectedView() {
      try {
        setError('')
        if (view === 'history') await loadHistory()
        else await loadPerformance()
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Outdoor movement data is unavailable.')
        }
      }
    }

    void loadSelectedView()
    return () => {
      active = false
    }
  }, [loading, view, loadHistory, loadPerformance])

  async function handleSignOut() {
    try {
      await signOut()
      window.location.replace('/mis/login')
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : 'Could not sign out.')
    }
  }

  async function refresh() {
    setError('')
    try {
      await Promise.all([loadOverview(), view === 'history' ? loadHistory() : Promise.resolve()])
      if (view === 'performance') await loadPerformance()
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Outdoor movement data could not be refreshed.')
    }
  }

  const filteredRecent = useMemo(() => recent.slice(0, 12), [recent])
  const totalAttempts = performance?.methods.reduce((total, row) => total + Number(row.attempts), 0) ?? 0
  const facePerformance = performance?.methods.find((row) => row.method === 'face')
  const qrPerformance = performance?.methods.find((row) => row.method === 'qr')

  if (loading) {
    return <MisPageLoading activeItem="outdoor-logs" breadcrumbs={['Business Operations', 'Outdoor In/Out Logs']} label="Loading outdoor logs" onSignOut={() => void handleSignOut()} session={session} />
  }
  if (!session) {
    return <main className="grid min-h-screen place-items-center bg-rose-50 text-sm text-red-800">{error || 'Your session could not be restored.'}</main>
  }

  const tabs: Array<{ key: View; label: string }> = [
    { key: 'status', label: 'Current status' },
    { key: 'history', label: 'Movement history' },
    { key: 'performance', label: 'Identification performance' },
  ]

  return (
    <MisLayout
      activeItem="outdoor-logs"
      breadcrumbs={['Business Operations', 'Outdoor In/Out Logs']}
      onSignOut={() => void handleSignOut()}
      session={session}
    >
      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">Care operations</p>
            <h1 className="mt-1 text-2xl font-bold text-ink">Outdoor In/Out Logs</h1>
            <p className="mt-1 max-w-2xl text-sm text-stone-600">Monitor resident departures, returns, and the performance of facial recognition and QR identification.</p>
          </div>
          <button className="inline-flex min-h-10 items-center gap-2 rounded-md border border-stone-300 bg-white px-3 text-sm font-semibold text-wine-900" onClick={() => void refresh()} type="button"><RefreshCw size={15} /> Refresh</button>
        </div>

        {error && <p aria-live="polite" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</p>}

        <nav aria-label="Outdoor log sections" className="flex gap-1 overflow-x-auto border-b border-rose-200">
          {tabs.map((tab) => <button aria-pressed={view === tab.key} className={`shrink-0 border-b-2 px-4 py-3 text-xs font-semibold ${view === tab.key ? 'border-wine-900 text-wine-900' : 'border-transparent text-stone-500'}`} key={tab.key} onClick={() => setView(tab.key)} type="button">{tab.label}</button>)}
        </nav>

        {view === 'status' && (
          <div className="space-y-5">
            <div className="grid gap-3 sm:grid-cols-3">
              <Metric label="Residents currently outside" value={outside.length.toString()} />
              <Metric label="Overdue returns" value={outside.filter((visit) => visit.overdue).length.toString()} tone="amber" />
              <Metric label="Return grace period" value={`${gracePeriod} min`} />
            </div>
            <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
              <header className="border-b border-rose-100 px-4 py-3"><h2 className="font-semibold text-wine-950">Currently outside</h2><p className="mt-1 text-xs text-stone-500">The expected return is monitored against the configured grace period.</p></header>
              {outside.length === 0 ? <p className="px-4 py-12 text-center text-sm text-stone-500">No residents are currently recorded as outside.</p> : (
                <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-stone-500"><tr>{['Visit', 'Resident', 'Purpose / destination', 'Accompanying staff', 'Checked out', 'Expected return', 'Status'].map((label) => <th className="px-4 py-3" key={label}>{label}</th>)}</tr></thead>
                  <tbody>{outside.map((visit) => <tr className="border-t border-rose-100" key={visit.id}>
                    <td className="px-4 py-3 font-mono text-xs">{visit.visitNumber}</td>
                    <td className="px-4 py-3"><p className="font-semibold">{visit.residentName}</p><p className="text-xs text-stone-500">{visit.residentNumber}</p></td>
                    <td className="px-4 py-3"><p>{visit.purposeKey === 'other' ? visit.purposeOtherDetail : visit.purposeKey.replaceAll('_', ' ')}</p><p className="text-xs text-stone-500">{visit.destination || 'Destination not recorded'}</p></td>
                    <td className="px-4 py-3">{visit.accompanyingStaff}</td>
                    <td className="px-4 py-3 text-xs">{dateTime(visit.checkedOutAt)}</td>
                    <td className="px-4 py-3 text-xs">{dateTime(visit.expectedReturnAt)}</td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${visit.overdue ? 'bg-amber-50 text-amber-900' : 'bg-blue-50 text-blue-900'}`}>{visit.overdue ? 'Overdue' : 'Outside'}</span></td>
                  </tr>)}</tbody>
                </table></div>
              )}
            </section>
            <MovementTable movements={filteredRecent} title="Recent movements" />
          </div>
        )}

        {view === 'history' && (
          <section className="space-y-3">
            <div className="grid gap-2 rounded-lg border border-[#f1dddd] bg-white p-3 sm:grid-cols-2 lg:grid-cols-5">
              <label className="relative sm:col-span-2 lg:col-span-1"><Search className="absolute left-3 top-2.5 text-stone-400" size={16} /><input className="min-h-9 w-full rounded-md border border-stone-300 pl-9 pr-3 text-sm" onChange={(event) => setSearch(event.target.value)} placeholder="Resident or visit" value={search} /></label>
              <select aria-label="Filter by direction" className="min-h-9 rounded-md border border-stone-300 bg-white px-3 text-sm" onChange={(event) => setDirection(event.target.value)} value={direction}><option value="">All directions</option><option value="out">Checked out</option><option value="in">Checked in</option></select>
              <select aria-label="Filter by identification method" className="min-h-9 rounded-md border border-stone-300 bg-white px-3 text-sm" onChange={(event) => setMethod(event.target.value)} value={method}><option value="">All methods</option><option value="face">Facial recognition</option><option value="qr">QR code</option><option value="manual">Manual search</option></select>
              <input aria-label="From date" className="min-h-9 rounded-md border border-stone-300 px-3 text-sm" onChange={(event) => setFrom(event.target.value)} type="date" value={from} />
              <input aria-label="To date" className="min-h-9 rounded-md border border-stone-300 px-3 text-sm" onChange={(event) => setTo(event.target.value)} type="date" value={to} />
            </div>
            <MovementTable movements={movements} title="Movement history" />
          </section>
        )}

        {view === 'performance' && (
          <section className="space-y-5">
            <PieChart
              description="Identification attempts grouped by method for the selected date range."
              items={(performance?.methods ?? []).map((row) => ({
                label: methodLabel(row.method),
                value: Number(row.attempts),
                color: row.method === 'face' ? '#78002f' : row.method === 'qr' ? '#2563eb' : '#78716c',
              }))}
              title="Identification attempts by method"
            />
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#f1dddd] bg-white p-4">
              <p className="text-sm text-stone-600">Attempts recorded: <span className="font-bold text-wine-900">{totalAttempts}</span></p>
              <div className="flex gap-2"><input aria-label="Performance start date" className="min-h-9 rounded-md border border-stone-300 px-3 text-sm" onChange={(event) => setFrom(event.target.value)} type="date" value={from} /><input aria-label="Performance end date" className="min-h-9 rounded-md border border-stone-300 px-3 text-sm" onChange={(event) => setTo(event.target.value)} type="date" value={to} /><button className="inline-flex min-h-9 items-center gap-2 rounded-md border border-stone-300 px-3 text-xs font-semibold text-wine-900" onClick={() => void downloadReport('outdoor', { from, to })} type="button"><ArrowDownToLine size={14} /> Export</button></div>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              <PerformanceCard label="Facial recognition" row={facePerformance} />
              <PerformanceCard label="QR code backup" row={qrPerformance} />
            </div>
            <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
              <header className="border-b border-rose-100 px-4 py-3"><h2 className="font-semibold text-wine-950">Daily identification attempts</h2></header>
              <div className="overflow-x-auto"><table className="w-full min-w-[600px] text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-stone-500"><tr>{['Date', 'Method', 'Attempts', 'Successful', 'Failed'].map((label) => <th className="px-4 py-3" key={label}>{label}</th>)}</tr></thead>
                <tbody>{(performance?.daily ?? []).map((row, index) => <tr className="border-t border-rose-100" key={`${row.date}-${row.method}-${index}`}><td className="px-4 py-3">{dateTime(row.date)}</td><td className="px-4 py-3">{methodLabel(row.method)}</td><td className="px-4 py-3">{row.attempts}</td><td className="px-4 py-3 text-emerald-800">{row.successful}</td><td className="px-4 py-3 text-red-800">{row.failed}</td></tr>)}</tbody>
              </table></div>
            </section>
          </section>
        )}
      </section>
    </MisLayout>
  )
}

function Metric({ label, value, tone = 'wine' }: { label: string; value: string; tone?: 'wine' | 'amber' }) {
  return <article className="rounded-lg border border-[#f1dddd] bg-white p-4"><p className="text-xs font-semibold text-stone-500">{label}</p><p className={`mt-2 text-xl font-bold ${tone === 'amber' ? 'text-amber-800' : 'text-wine-950'}`}>{value}</p></article>
}

function MovementTable({ movements, title }: { movements: OutdoorMovement[]; title: string }) {
  return (
    <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
      <header className="border-b border-rose-100 px-4 py-3"><h2 className="font-semibold text-wine-950">{title}</h2></header>
      {movements.length === 0 ? <p className="px-4 py-9 text-center text-sm text-stone-500">No movement records match this view.</p> : (
        <div className="overflow-x-auto"><table className="w-full min-w-[800px] text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-stone-500"><tr>{['Date and time', 'Resident', 'Direction', 'Identification', 'Confidence', 'Recorded by'].map((label) => <th className="px-4 py-3" key={label}>{label}</th>)}</tr></thead>
          <tbody>{movements.map((movement) => <tr className="border-t border-rose-100" key={movement.id}>
            <td className="px-4 py-3 text-xs">{dateTime(movement.occurredAt)}</td>
            <td className="px-4 py-3"><p className="font-semibold">{movement.residentName}</p><p className="text-xs text-stone-500">{movement.residentNumber} · {movement.visitNumber}</p></td>
            <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${movement.direction === 'out' ? 'bg-amber-50 text-amber-900' : 'bg-emerald-50 text-emerald-900'}`}>{movement.direction === 'out' ? 'Out' : 'In'}</span></td>
            <td className="px-4 py-3">{methodLabel(movement.identificationMethod)}</td>
            <td className="px-4 py-3">{movement.confidencePercent === null ? '—' : `${movement.confidencePercent}%`}</td>
            <td className="px-4 py-3">{movement.recordedBy}</td>
          </tr>)}</tbody>
        </table></div>
      )}
    </section>
  )
}

function PerformanceCard({
  label,
  row,
}: {
  label: string
  row: { attempts: string; successful: string; failed: string; successRatePercent: string } | undefined
}) {
  return (
    <article className="rounded-lg border border-[#f1dddd] bg-white p-5">
      <h2 className="font-semibold text-wine-950">{label}</h2>
      <p className="mt-3 text-3xl font-bold text-wine-900">{row?.successRatePercent ?? '0'}%</p>
      <p className="mt-1 text-xs text-stone-500">successful identification rate</p>
      <div className="mt-4 grid grid-cols-3 gap-3 border-t border-rose-100 pt-4 text-sm">
        <div><p className="text-xs text-stone-500">Attempts</p><p className="mt-1 font-semibold">{row?.attempts ?? '0'}</p></div>
        <div><p className="text-xs text-stone-500">Success</p><p className="mt-1 font-semibold text-emerald-800">{row?.successful ?? '0'}</p></div>
        <div><p className="text-xs text-stone-500">Failed</p><p className="mt-1 font-semibold text-red-800">{row?.failed ?? '0'}</p></div>
      </div>
    </article>
  )
}
