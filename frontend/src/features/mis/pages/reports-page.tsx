import { ArrowDownToLine, Search } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { authenticatedFetch, restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../components/mis-layout'
import MisPageLoading from '../components/mis-page-loading'
import { downloadReport, getReport } from '../operations-api'

const reportOptions = [
  { key: 'residents', label: 'Resident register', permission: 'reports.residents' },
  { key: 'admissions', label: 'Admissions', permission: 'reports.residents' },
  { key: 'health', label: 'Resident health assessments', permission: 'reports.health' },
  { key: 'rooms', label: 'Room occupancy', permission: 'reports.rooms' },
  { key: 'maintenance', label: 'Maintenance tasks', permission: 'reports.maintenance' },
  { key: 'inventory', label: 'Supply inventory', permission: 'reports.inventory' },
  { key: 'donations', label: 'Donations and income', permission: 'reports.donations' },
  { key: 'outdoor', label: 'Outdoor movements', permission: 'reports.outdoor' },
  { key: 'activity', label: 'System activity', permission: 'reports.activity' },
]

function displayValue(value: unknown) {
  if (value === null || value === undefined || value === '') return '—'
  if (typeof value === 'boolean') return value ? 'Active' : 'Inactive'
  if (value instanceof Date) return value.toLocaleString()
  return String(value)
}

export default function ReportsPage() {
  const [session, setSession] = useState<AuthSession | null>(null)
  const [permissions, setPermissions] = useState<string[]>([])
  const [reportKey, setReportKey] = useState('')
  const [report, setReport] = useState<Awaited<ReturnType<typeof getReport>> | null>(null)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [running, setRunning] = useState(false)
  const [error, setError] = useState('')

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
        const response = await authenticatedFetch('/api/mis/permissions')
        const result = (await response.json()) as { permissions?: string[]; error?: string }
        if (!response.ok) throw new Error(result.error ?? 'Report permissions could not be loaded.')
        if (active) {
          const nextPermissions = result.permissions ?? []
          setPermissions(nextPermissions)
          setReportKey(reportOptions.find((option) => nextPermissions.includes(option.permission))?.key ?? '')
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Reports are unavailable.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void initialize()
    return () => {
      active = false
    }
  }, [])

  const availableReports = useMemo(
    () => reportOptions.filter((option) => permissions.includes(option.permission)),
    [permissions],
  )

  async function runSelectedReport() {
    if (!reportKey) return
    setRunning(true)
    setError('')
    try {
      setReport(await getReport(reportKey, { from, to, search }))
    } catch (reportError) {
      setReport(null)
      setError(reportError instanceof Error ? reportError.message : 'The report could not be generated.')
    } finally {
      setRunning(false)
    }
  }

  async function exportSelectedReport() {
    if (!reportKey) return
    setError('')
    try {
      await downloadReport(reportKey, { from, to, search })
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : 'The report could not be exported.')
    }
  }

  async function handleSignOut() {
    try {
      await signOut()
      window.location.replace('/mis/login')
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : 'Could not sign out.')
    }
  }

  if (loading) return <MisPageLoading activeItem="reports" breadcrumbs={['Reports']} label="Loading reports" onSignOut={() => void handleSignOut()} session={session} />
  if (!session) return <main className="grid min-h-screen place-items-center bg-rose-50 text-sm text-red-800">{error || 'Your session could not be restored.'}</main>

  return (
    <MisLayout activeItem="reports" breadcrumbs={['System Operations', 'Reports']} onSignOut={() => void handleSignOut()} session={session}>
      <section className="space-y-5">
        <div><p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">System operations</p><h1 className="mt-1 text-2xl font-bold text-ink">Reports</h1><p className="mt-1 max-w-2xl text-sm text-stone-600">Generate role-authorized operational reports and export filtered results for review.</p></div>
        {error && <p aria-live="polite" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</p>}
        <section className="rounded-lg border border-[#f1dddd] bg-white p-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <label className="grid gap-1 text-xs font-semibold text-stone-700 lg:col-span-2">Report<select className="min-h-10 rounded-md border border-stone-300 bg-white px-3 text-sm font-normal" onChange={(event) => { setReportKey(event.target.value); setReport(null) }} value={reportKey}><option value="">Select a report</option>{availableReports.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select></label>
            <label className="grid gap-1 text-xs font-semibold text-stone-700">From<input className="min-h-10 rounded-md border border-stone-300 px-3 text-sm font-normal" onChange={(event) => setFrom(event.target.value)} type="date" value={from} /></label>
            <label className="grid gap-1 text-xs font-semibold text-stone-700">To<input className="min-h-10 rounded-md border border-stone-300 px-3 text-sm font-normal" onChange={(event) => setTo(event.target.value)} type="date" value={to} /></label>
            <label className="grid min-w-0 content-end gap-1 text-xs font-semibold text-stone-700">
              <span className="sr-only">Search</span>
              <span className="relative block">
                <Search
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-y-0 left-3 my-auto text-stone-400"
                  size={16}
                />
                <input
                  className="min-h-10 w-full min-w-0 rounded-md border border-stone-300 pl-9 pr-3 text-sm font-normal"
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search report rows"
                  value={search}
                />
              </span>
            </label>
          </div>
          <div className="mt-4 flex flex-wrap justify-end gap-2">
            <button className="min-h-9 rounded-md border border-stone-300 px-4 text-sm font-semibold text-wine-900 disabled:opacity-50" disabled={!reportKey || running} onClick={() => void runSelectedReport()} type="button">{running ? 'Generating…' : 'Generate report'}</button>
            <button className="inline-flex min-h-9 items-center gap-2 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-50" disabled={!reportKey} onClick={() => void exportSelectedReport()} type="button"><ArrowDownToLine size={15} /> Export CSV</button>
          </div>
        </section>

        {report && (
          <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-100 px-4 py-3"><div><h2 className="font-semibold text-wine-950">{report.title}</h2><p className="mt-1 text-xs text-stone-500">{report.rows.length.toLocaleString()} rows · Maximum 1,000 per generated report</p></div><p className="text-xs text-stone-500">{report.period.from || report.period.to ? `${report.period.from || 'Beginning'} — ${report.period.to || 'Today'}` : 'All dates'}</p></header>
            {report.rows.length === 0 ? <p className="px-4 py-12 text-center text-sm text-stone-500">No records match the selected report filters.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-stone-500"><tr>{report.columns.map((column) => <th className="px-4 py-3" key={column.key}>{column.label}</th>)}</tr></thead>
              <tbody>{report.rows.map((row, index) => <tr className="border-t border-rose-100" key={index}>{report.columns.map((column) => <td className="max-w-[360px] px-4 py-3" key={column.key}>{displayValue(row[column.key])}</td>)}</tr>)}</tbody>
            </table></div>}
          </section>
        )}
      </section>
    </MisLayout>
  )
}
