import { AlertTriangle, Database, Download, LoaderCircle, Plus, RefreshCw, Save } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../components/mis-layout'
import MisPageLoading from '../components/mis-page-loading'
import {
  createDatabaseBackup,
  createReferenceValue,
  downloadDatabaseBackup,
  getDatabaseSettings,
  getReferenceValues,
  listDatabaseBackups,
  restoreDatabaseBackup,
  updateDatabaseSettings,
  updateReferenceValue,
  type DatabaseBackup,
  type ReferenceValue,
  type SystemSetting,
} from '../operations-api'

type View = 'backups' | 'references' | 'settings'

const referenceListsThatAllowAdd = new Set([
  'conditions_allergies',
  'medicines',
  'referral_sources',
  'document_types',
  'departments',
  'income_categories',
  'outing_purposes',
])

function dateTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString()
}

function bytesLabel(value: string) {
  const bytes = Number(value)
  if (!Number.isFinite(bytes)) return '—'
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export default function DatabaseManagementPage() {
  const [session, setSession] = useState<AuthSession | null>(null)
  const [view, setView] = useState<View>('backups')
  const [backups, setBackups] = useState<DatabaseBackup[]>([])
  const [references, setReferences] = useState<ReferenceValue[]>([])
  const [settings, setSettings] = useState<SystemSetting[]>([])
  const [settingsDraft, setSettingsDraft] = useState<Record<string, number>>({})
  const [activeList, setActiveList] = useState('')
  const [addValueOpen, setAddValueOpen] = useState(false)
  const [restoreTarget, setRestoreTarget] = useState<DatabaseBackup | null>(null)
  const [restoreConfirmation, setRestoreConfirmation] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const loadData = useCallback(async () => {
    const [backupRows, referenceRows, systemSettings] = await Promise.all([
      listDatabaseBackups(),
      getReferenceValues(),
      getDatabaseSettings(),
    ])
    setBackups(backupRows)
    setReferences(referenceRows)
    setSettings(systemSettings)
    setSettingsDraft(Object.fromEntries(systemSettings.map((setting) => [setting.settingKey, setting.numericValue])))
    setActiveList((current) => current || referenceRows[0]?.listKey || '')
  }, [])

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
        await loadData()
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Database management is unavailable.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void initialize()
    return () => {
      active = false
    }
  }, [loadData])

  async function refresh() {
    setError('')
    try {
      await loadData()
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Database data could not be refreshed.')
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

  async function handleCreateBackup() {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const backup = await createDatabaseBackup()
      await loadData()
      setNotice(`Backup ${backup.filename} completed and verified.`)
    } catch (backupError) {
      setError(backupError instanceof Error ? backupError.message : 'The database backup could not be created.')
    } finally {
      setSaving(false)
    }
  }

  async function handleDownload(backup: DatabaseBackup) {
    setError('')
    try {
      await downloadDatabaseBackup(backup.id, backup.filename)
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : 'The backup could not be downloaded.')
    }
  }

  async function handleRestore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!restoreTarget) return
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const result = await restoreDatabaseBackup(restoreTarget.id, restoreConfirmation)
      setNotice(`${result.message} A pre-restore safety backup is saved as ${result.safetyBackupId}.`)
      setRestoreTarget(null)
      setRestoreConfirmation('')
      await loadData()
    } catch (restoreError) {
      setError(restoreError instanceof Error ? restoreError.message : 'The database could not be restored.')
    } finally {
      setSaving(false)
    }
  }

  async function handleSaveSettings() {
    setSaving(true)
    setError('')
    setNotice('')
    try {
      const updated = await updateDatabaseSettings(
        settings.map((setting) => ({
          settingKey: setting.settingKey,
          numericValue: settingsDraft[setting.settingKey] ?? setting.numericValue,
        })),
      )
      setSettings(updated)
      setSettingsDraft(Object.fromEntries(updated.map((setting) => [setting.settingKey, setting.numericValue])))
      setNotice('System settings saved.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'System settings could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  async function handleCreateReference(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const label = String(form.get('label') ?? '').trim()
    const valueKey = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    setSaving(true)
    setError('')
    try {
      await createReferenceValue(activeList, {
        valueKey,
        label,
        description: String(form.get('description') ?? ''),
      })
      await refresh()
      setAddValueOpen(false)
      setNotice('Reference value added.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The reference value could not be added.')
    } finally {
      setSaving(false)
    }
  }

  async function handleUpdateReference(reference: ReferenceValue, active: boolean) {
    setSaving(true)
    setError('')
    try {
      await updateReferenceValue(reference.listKey, reference.valueKey, { active })
      await refresh()
      setNotice(`Reference value ${active ? 'activated' : 'deactivated'}.`)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The reference value could not be updated.')
    } finally {
      setSaving(false)
    }
  }

  const groupedReferences = useMemo(() => {
    const groups = new Map<string, ReferenceValue[]>()
    for (const reference of references) {
      const values = groups.get(reference.listKey) ?? []
      values.push(reference)
      groups.set(reference.listKey, values)
    }
    return [...groups.entries()]
  }, [references])
  const listValues = references.filter((reference) => reference.listKey === activeList)
  const hasSettingsChanges = settings.some((setting) => settingsDraft[setting.settingKey] !== setting.numericValue)

  if (loading) return <MisPageLoading activeItem="database" breadcrumbs={['System Operations', 'Database Management']} label="Loading database management" onSignOut={() => void handleSignOut()} session={session} />
  if (!session) return <main className="grid min-h-screen place-items-center bg-rose-50 text-sm text-red-800">{error || 'Your session could not be restored.'}</main>

  const tabs: Array<{ key: View; label: string }> = [
    { key: 'backups', label: 'Backups & restore' },
    { key: 'references', label: 'Reference lists' },
    { key: 'settings', label: 'System settings' },
  ]

  return (
    <>
      <MisLayout activeItem="database" breadcrumbs={['System Operations', 'Database Management']} onSignOut={() => void handleSignOut()} session={session}>
        <section className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">System operations</p>
              <h1 className="mt-1 text-2xl font-bold text-ink">Database Management</h1>
              <p className="mt-1 max-w-2xl text-sm text-stone-600">Protect operational records with verified backups, controlled reference values, and validated system settings.</p>
            </div>
            <button className="inline-flex min-h-10 items-center gap-2 rounded-md border border-stone-300 bg-white px-3 text-sm font-semibold text-wine-900" onClick={() => void refresh()} type="button"><RefreshCw size={15} /> Refresh</button>
          </div>
          {error && <p aria-live="polite" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</p>}
          {notice && <p aria-live="polite" className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">{notice}</p>}
          <nav aria-label="Database management sections" className="flex gap-1 overflow-x-auto border-b border-rose-200">{tabs.map((tab) => <button className={`shrink-0 border-b-2 px-4 py-3 text-xs font-semibold ${view === tab.key ? 'border-wine-900 text-wine-900' : 'border-transparent text-stone-500'}`} key={tab.key} onClick={() => setView(tab.key)} type="button">{tab.label}</button>)}</nav>

          {view === 'backups' && (
            <section className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#f1dddd] bg-white p-4">
                <div className="flex items-start gap-3"><span className="grid size-10 place-items-center rounded-lg bg-rose-50 text-wine-900"><Database size={20} /></span><div><h2 className="font-semibold text-wine-950">Automated and manual backups</h2><p className="mt-1 max-w-2xl text-xs leading-5 text-stone-600">Nightly backups run after 02:00 UTC. Completed backups expire according to the retention setting. Keep BACKUP_DIRECTORY on persistent storage in production.</p></div></div>
                <button className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={saving} onClick={() => void handleCreateBackup()} type="button">{saving ? <LoaderCircle className="animate-spin" size={16} /> : <Plus size={16} />} Create backup now</button>
              </div>
              <div className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
                <div className="border-b border-rose-100 px-4 py-3"><h2 className="font-semibold text-wine-950">Backup archive</h2><p className="mt-1 text-xs text-stone-500">Each download is checked against its stored SHA-256 integrity hash.</p></div>
                {backups.length === 0 ? <p className="px-4 py-12 text-center text-sm text-stone-500">No database backups have been created.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[800px] text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-stone-500"><tr>{['Backup file', 'Created', 'Size', 'Expires', 'Integrity', 'Actions'].map((label) => <th className="px-4 py-3" key={label}>{label}</th>)}</tr></thead>
                  <tbody>{backups.map((backup) => <tr className="border-t border-rose-100" key={backup.id}>
                    <td className="px-4 py-3 font-mono text-xs">{backup.filename}</td>
                    <td className="px-4 py-3 text-xs">{dateTime(backup.createdAt)}</td>
                    <td className="px-4 py-3">{bytesLabel(backup.sizeBytes)}</td>
                    <td className="px-4 py-3 text-xs">{dateTime(backup.expiresAt)}</td>
                    <td className="px-4 py-3"><span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">SHA-256 recorded</span></td>
                    <td className="px-4 py-3"><div className="flex gap-2"><button className="inline-flex min-h-8 items-center gap-1 rounded border border-stone-300 px-2 text-xs font-semibold text-wine-900" onClick={() => void handleDownload(backup)} type="button"><Download size={13} /> Download</button><button className="min-h-8 rounded border border-red-200 px-2 text-xs font-semibold text-red-800" onClick={() => { setRestoreTarget(backup); setRestoreConfirmation('') }} type="button">Restore</button></div></td>
                  </tr>)}</tbody>
                </table></div>}
              </div>
              <p className="flex items-start gap-2 rounded-md bg-amber-50 px-4 py-3 text-xs leading-5 text-amber-900"><AlertTriangle className="mt-0.5 shrink-0" size={15} /> A restore replaces current application data. The system creates a safety backup before restoring, but access may be interrupted while PostgreSQL restores the archive.</p>
            </section>
          )}

          {view === 'references' && (
            <section className="grid gap-4 lg:grid-cols-[230px_minmax(0,1fr)]">
              <div className="rounded-lg border border-[#f1dddd] bg-white p-3">
                <h2 className="px-2 py-2 text-sm font-semibold text-wine-950">Reference lists</h2>
                <div className="grid gap-1">{groupedReferences.map(([listKey]) => <button className={`rounded-md px-3 py-2 text-left text-sm capitalize ${activeList === listKey ? 'bg-rose-50 font-semibold text-wine-900' : 'text-stone-700 hover:bg-stone-50'}`} key={listKey} onClick={() => setActiveList(listKey)} type="button">{listKey.replaceAll('_', ' ')}</button>)}</div>
              </div>
              <div className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-100 bg-[#fff9f9] px-4 py-3"><div><h2 className="font-semibold capitalize text-wine-950">{activeList.replaceAll('_', ' ')}</h2><p className="mt-1 text-xs text-stone-500">Fixed values are system-controlled. Other values can be deactivated but are never deleted.</p></div>{referenceListsThatAllowAdd.has(activeList) && <button className="inline-flex min-h-9 items-center gap-1.5 rounded-md bg-wine-900 px-3 text-xs font-semibold text-white" onClick={() => setAddValueOpen(true)} type="button"><Plus size={14} /> Add value</button>}</div>
                <div className="divide-y divide-rose-100">{listValues.map((reference) => <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3" key={reference.valueKey}><div><p className="font-semibold text-ink">{reference.label}</p><p className="mt-1 text-xs text-stone-500">{reference.valueKey}{reference.description ? ` · ${reference.description}` : ''}</p></div><div className="flex items-center gap-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${reference.active ? 'bg-emerald-50 text-emerald-800' : 'bg-stone-100 text-stone-600'}`}>{reference.active ? 'Active' : 'Inactive'}</span>{reference.fixed ? <span className="text-xs text-stone-400">Fixed</span> : <button className="text-xs font-semibold text-wine-900 underline disabled:opacity-40" disabled={saving} onClick={() => void handleUpdateReference(reference, !reference.active)} type="button">{reference.active ? 'Deactivate' : 'Activate'}</button>}</div></div>)}</div>
              </div>
            </section>
          )}

          {view === 'settings' && (
            <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-100 bg-[#fff9f9] px-4 py-3"><div><h2 className="font-semibold text-wine-950">System settings</h2><p className="mt-1 text-xs text-stone-500">Settings are validated together to preserve identification safety thresholds.</p></div><button className="inline-flex min-h-9 items-center gap-2 rounded-md bg-wine-900 px-3 text-xs font-semibold text-white disabled:opacity-60" disabled={saving || !hasSettingsChanges} onClick={() => void handleSaveSettings()} type="button">{saving ? <LoaderCircle className="animate-spin" size={14} /> : <Save size={14} />} Save settings</button></div>
              <div className="divide-y divide-rose-100">{settings.map((setting) => <label className="grid gap-3 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_160px]" key={setting.settingKey}><span><span className="block text-sm font-semibold text-ink">{setting.displayName}</span><span className="mt-1 block max-w-3xl text-xs leading-5 text-stone-500">{setting.description} Range: {setting.minimumValue}–{setting.maximumValue}.</span></span><input aria-label={setting.displayName} className="min-h-10 rounded-md border border-stone-300 px-3 text-sm" max={setting.maximumValue} min={setting.minimumValue} onChange={(event) => setSettingsDraft((current) => ({ ...current, [setting.settingKey]: Number(event.target.value) }))} type="number" value={settingsDraft[setting.settingKey] ?? setting.numericValue} /></label>)}</div>
            </section>
          )}
        </section>
      </MisLayout>

      {addValueOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <section aria-labelledby="reference-add-title" aria-modal="true" className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl" role="dialog">
            <h2 className="font-bold text-wine-950" id="reference-add-title">Add reference value</h2>
            <form className="mt-4 grid gap-4" onSubmit={(event) => void handleCreateReference(event)}>
              <label className="grid gap-1.5 text-xs font-semibold text-stone-700">Label<input className="min-h-10 rounded-md border border-stone-300 px-3 text-sm font-normal" maxLength={120} minLength={2} name="label" required /></label>
              <label className="grid gap-1.5 text-xs font-semibold text-stone-700">Description <span className="font-normal text-stone-500">(optional)</span><textarea className="min-h-20 rounded-md border border-stone-300 p-3 text-sm font-normal" maxLength={500} name="description" rows={3} /></label>
              <p className="text-xs text-stone-500">A stable key is generated from the label. Existing operational records are not deleted when values are deactivated.</p>
              <div className="flex justify-end gap-2"><button className="min-h-9 rounded border border-stone-300 px-3 text-sm" onClick={() => setAddValueOpen(false)} type="button">Cancel</button><button className="min-h-9 rounded bg-wine-900 px-3 text-sm font-semibold text-white disabled:opacity-50" disabled={saving} type="submit">{saving ? 'Saving' : 'Add value'}</button></div>
            </form>
          </section>
        </div>
      )}

      {restoreTarget && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
          <section aria-labelledby="restore-title" aria-modal="true" className="w-full max-w-xl rounded-xl bg-white p-5 shadow-xl" role="dialog">
            <div className="flex items-start gap-3"><AlertTriangle className="mt-1 shrink-0 text-red-800" /><div><h2 className="font-bold text-red-900" id="restore-title">Restore database backup?</h2><p className="mt-2 text-sm leading-6 text-stone-600">This replaces current operational records with the contents of <span className="font-mono text-xs">{restoreTarget.filename}</span>. A safety backup will be created before proceeding.</p></div></div>
            {error && <p aria-live="polite" className="mt-4 rounded bg-red-50 p-3 text-sm text-red-800" role="alert">{error}</p>}
            <form className="mt-5 grid gap-4" onSubmit={(event) => void handleRestore(event)}>
              <label className="grid gap-1.5 text-xs font-semibold text-stone-700">Type <span className="font-mono">RESTORE {restoreTarget.id.slice(0, 8)}</span> to continue<input className="min-h-10 rounded-md border border-stone-300 px-3 text-sm font-normal" onChange={(event) => setRestoreConfirmation(event.target.value)} required value={restoreConfirmation} /></label>
              <div className="flex justify-end gap-2"><button className="min-h-9 rounded border border-stone-300 px-3 text-sm" onClick={() => { setRestoreTarget(null); setError('') }} type="button">Cancel</button><button className="min-h-9 rounded bg-red-800 px-3 text-sm font-semibold text-white disabled:opacity-50" disabled={saving || restoreConfirmation !== `RESTORE ${restoreTarget.id.slice(0, 8)}`} type="submit">{saving ? 'Restoring' : 'Restore database'}</button></div>
            </form>
          </section>
        </div>
      )}
    </>
  )
}
