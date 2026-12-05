import { ArrowDownToLine, RefreshCw, Search } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../components/mis-layout'
import MisPageLoading from '../components/mis-page-loading'
import { downloadActivityLogs, getActivityLogs } from '../operations-api'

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

export default function ActivityLogsPage() {
  const [session, setSession] = useState<AuthSession | null>(null)
  const [logs, setLogs] = useState<Awaited<ReturnType<typeof getActivityLogs>>['logs']>([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [moduleKey, setModuleKey] = useState('')
  const [actionKey, setActionKey] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadLogs = useCallback(async (nextPage = 1) => {
    const result = await getActivityLogs({
      search,
      module: moduleKey,
      action: actionKey,
      from,
      to,
      page: String(nextPage),
    })
    setLogs(result.logs)
    setTotal(result.total)
    setPage(result.page)
  }, [search, moduleKey, actionKey, from, to])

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
        const result = await getActivityLogs()
        if (active) {
          setLogs(result.logs)
          setTotal(result.total)
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Activity logs are unavailable.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void initialize()
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (loading) return
    let active = true
    async function applyFilters() {
      try {
        setError('')
        await loadLogs(1)
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Activity logs could not be loaded.')
      }
    }
    void applyFilters()
    return () => {
      active = false
    }
  }, [loading, loadLogs])

  async function handleSignOut() {
    try {
      await signOut()
      window.location.replace('/mis/login')
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : 'Could not sign out.')
    }
  }

  async function handleExport() {
    setError('')
    try {
      await downloadActivityLogs({
        search,
        module: moduleKey,
        action: actionKey,
        from,
        to,
      })
    } catch (exportError) {
      setError(exportError instanceof Error ? exportError.message : 'Activity logs could not be exported.')
    }
  }

  if (loading) return <MisPageLoading activeItem="activity" breadcrumbs={['System Operations', 'Activity Logs']} label="Loading activity logs" onSignOut={() => void handleSignOut()} session={session} />
  if (!session) return <main className="grid min-h-screen place-items-center bg-rose-50 text-sm text-red-800">{error || 'Your session could not be restored.'}</main>

  const pageCount = Math.max(1, Math.ceil(total / 50))

  return (
    <MisLayout activeItem="activity" breadcrumbs={['System Operations', 'Activity Logs']} onSignOut={() => void handleSignOut()} session={session}>
      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div><p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">System operations</p><h1 className="mt-1 text-2xl font-bold text-ink">Activity Logs</h1><p className="mt-1 max-w-2xl text-sm text-stone-600">Append-only records of important staff actions across system modules. Entries cannot be edited or deleted.</p></div>
          <div className="flex gap-2">
            <button className="inline-flex min-h-10 items-center gap-2 rounded-md border border-stone-300 bg-white px-3 text-sm font-semibold text-wine-900" onClick={() => void loadLogs(page)} type="button"><RefreshCw size={15} /> Refresh</button>
            <button className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-3 text-sm font-semibold text-white" onClick={() => void handleExport()} type="button"><ArrowDownToLine size={15} /> Export CSV</button>
          </div>
        </div>

        {error && <p aria-live="polite" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</p>}

        <div className="grid gap-2 rounded-lg border border-[#f1dddd] bg-white p-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="relative sm:col-span-2 lg:col-span-1"><Search className="absolute left-3 top-2.5 text-stone-400" size={16} /><input className="min-h-9 w-full rounded-md border border-stone-300 pl-9 pr-3 text-sm" onChange={(event) => setSearch(event.target.value)} placeholder="Staff or activity text" value={search} /></label>
          <select aria-label="Filter by module" className="min-h-9 rounded-md border border-stone-300 bg-white px-3 text-sm" onChange={(event) => setModuleKey(event.target.value)} value={moduleKey}><option value="">All modules</option>{['auth', 'staff', 'residents', 'admissions', 'cases', 'health', 'rooms', 'maintenance', 'inventory', 'assets', 'donations', 'outdoor', 'database', 'activity', 'reports'].map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select>
          <select aria-label="Filter by action" className="min-h-9 rounded-md border border-stone-300 bg-white px-3 text-sm" onChange={(event) => setActionKey(event.target.value)} value={actionKey}><option value="">All actions</option>{['create', 'update', 'status', 'backup', 'sign_in', 'export', 'restore'].map((value) => <option key={value} value={value}>{value.replaceAll('_', ' ')}</option>)}</select>
          <input aria-label="From date" className="min-h-9 rounded-md border border-stone-300 px-3 text-sm" onChange={(event) => setFrom(event.target.value)} type="date" value={from} />
          <input aria-label="To date" className="min-h-9 rounded-md border border-stone-300 px-3 text-sm" onChange={(event) => setTo(event.target.value)} type="date" value={to} />
        </div>

        <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-100 px-4 py-3"><h2 className="font-semibold text-wine-950">Staff activity</h2><p className="text-xs text-stone-500">{total.toLocaleString()} matching records</p></header>
          {logs.length === 0 ? <p className="px-4 py-12 text-center text-sm text-stone-500">No activity records match the selected filters.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-stone-500"><tr>{['Date and time', 'Staff member', 'Role', 'Module', 'Action', 'Description'].map((label) => <th className="px-4 py-3" key={label}>{label}</th>)}</tr></thead>
            <tbody>{logs.map((log) => <tr className="border-t border-rose-100" key={log.id}><td className="whitespace-nowrap px-4 py-3 text-xs">{dateTime(log.createdAt)}</td><td className="px-4 py-3 font-semibold">{log.staffName}</td><td className="px-4 py-3 capitalize">{log.staffRole.replaceAll('_', ' ')}</td><td className="px-4 py-3 capitalize">{log.moduleKey.replaceAll('_', ' ')}</td><td className="px-4 py-3 capitalize">{log.actionKey.replaceAll('_', ' ')}</td><td className="max-w-[360px] px-4 py-3 text-xs text-stone-600">{log.description}</td></tr>)}</tbody>
          </table></div>}
          <footer className="flex items-center justify-between border-t border-rose-100 px-4 py-3 text-xs text-stone-600"><span>Page {page} of {pageCount}</span><div className="flex gap-2"><button className="min-h-8 rounded border border-stone-300 px-3 disabled:opacity-40" disabled={page <= 1} onClick={() => void loadLogs(page - 1)} type="button">Previous</button><button className="min-h-8 rounded border border-stone-300 px-3 disabled:opacity-40" disabled={page >= pageCount} onClick={() => void loadLogs(page + 1)} type="button">Next</button></div></footer>
        </section>
      </section>
    </MisLayout>
  )
}
