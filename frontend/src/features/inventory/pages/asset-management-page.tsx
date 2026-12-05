import {
  AlertTriangle,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { getStaffPermissions, restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../../mis/components/mis-layout'
import MisPageLoading from '../../mis/components/mis-page-loading'
import { PieChart } from '../../mis/components/data-visualizations'
import {
  createAsset,
  getAsset,
  getAssetReference,
  listAssetCategories,
  listAssets,
  updateAsset,
  updateAssetStatus,
  type AssetCategory,
  type AssetInput,
  type AssetRecord,
  type AssetReference,
  type AssetStatus,
} from '../assets-api'

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'
type AssetDialog = AssetRecord | null | undefined
type AssetDetail = Awaited<ReturnType<typeof getAsset>>

const statusLabels: Record<AssetStatus, string> = {
  in_service: 'In service',
  under_maintenance: 'Under maintenance',
  out_of_service: 'Out of service',
  disposed: 'Disposed',
}

function dateLabel(value: string | null | undefined) {
  if (!value) return '—'
  const date = new Date(`${value.slice(0, 10)}T00:00:00`)
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function today() {
  const date = new Date()
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

function inputClass() {
  return 'min-h-10 rounded-md border border-stone-300 bg-white px-3 text-sm text-ink focus:border-wine-900 focus:outline-none focus:ring-1 focus:ring-wine-900'
}

function Field({
  label,
  required = false,
  children,
}: {
  label: string
  required?: boolean
  children: ReactNode
}) {
  return (
    <label className="grid gap-1.5 text-xs font-semibold text-stone-700">
      <span>{label}{required && <span className="ml-1 text-red-700">*</span>}</span>
      {children}
    </label>
  )
}

function Dialog({
  title,
  close,
  children,
  wide = false,
}: {
  title: string
  close: () => void
  children: ReactNode
  wide?: boolean
}) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/40 p-4" onMouseDown={(event) => {
      if (event.target === event.currentTarget) close()
    }}>
      <section aria-labelledby="asset-dialog-title" aria-modal="true" className={`my-auto max-h-[92vh] w-full ${wide ? 'max-w-5xl' : 'max-w-2xl'} overflow-y-auto rounded-xl bg-white shadow-xl`} role="dialog">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-rose-100 bg-white px-5 py-4">
          <h2 className="font-bold text-ink" id="asset-dialog-title">{title}</h2>
          <button aria-label="Close dialog" className="rounded p-1 text-stone-500 hover:bg-rose-50" onClick={close} type="button"><X size={18} /></button>
        </header>
        {children}
      </section>
    </div>
  )
}

function Feedback({ value }: { value: string }) {
  if (!value) return null
  const failure = /could not|cannot|failed|invalid|unavailable|resolve/i.test(value)
  return <div aria-live="polite" className={`rounded-md border px-4 py-3 text-sm ${failure ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>{value}</div>
}

function AssetBadge({ status }: { status: AssetStatus }) {
  const style = status === 'in_service'
    ? 'bg-emerald-50 text-emerald-800'
    : status === 'disposed'
      ? 'bg-stone-100 text-stone-600'
      : status === 'out_of_service'
        ? 'bg-red-50 text-red-800'
        : 'bg-amber-50 text-amber-800'
  return <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${style}`}>{statusLabels[status]}</span>
}

function AssetForm({
  asset,
  reference,
  busy,
  onClose,
  onSave,
}: {
  asset: AssetRecord | null
  reference: AssetReference
  busy: boolean
  onClose: () => void
  onSave: (input: AssetInput) => void
}) {
  const [categoryKey, setCategoryKey] = useState(asset?.categoryKey ?? reference.categories[0]?.categoryKey ?? '')
  const [acquisitionMethod, setAcquisitionMethod] = useState<AssetInput['acquisitionMethod']>(asset?.acquisitionMethod ?? 'purchased')
  const [locationMode, setLocationMode] = useState(asset?.roomId ? 'room' : 'other')
  const [error, setError] = useState('')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const otherLocation = locationMode === 'other' ? String(data.get('otherLocation')).trim() : ''
    const input: AssetInput = {
      name: String(data.get('name')).trim(),
      categoryKey,
      categoryOtherDetail: categoryKey === 'other' ? String(data.get('categoryOtherDetail')).trim() : null,
      serialNumber: String(data.get('serialNumber')).trim() || null,
      brand: String(data.get('brand')).trim() || null,
      model: String(data.get('model')).trim() || null,
      acquisitionMethod,
      acquisitionOtherDetail: acquisitionMethod === 'other' ? String(data.get('acquisitionOtherDetail')).trim() : null,
      acquiredOn: String(data.get('acquiredOn')),
      valuePhp: String(data.get('valuePhp')).trim() ? Number(data.get('valuePhp')) : null,
      warrantyUntil: String(data.get('warrantyUntil')).trim() || null,
      roomId: locationMode === 'room' ? String(data.get('roomId') || '') || null : null,
      residentId: String(data.get('residentId') || '') || null,
      otherLocation: locationMode === 'other' ? otherLocation : null,
      condition: String(data.get('condition')) as AssetInput['condition'],
      notes: String(data.get('notes')).trim() || null,
    }
    if (categoryKey === 'other' && (input.categoryOtherDetail?.length ?? 0) < 2) {
      setError('Describe the asset category when Other is selected.')
      return
    }
    if (acquisitionMethod === 'other' && (input.acquisitionOtherDetail?.length ?? 0) < 2) {
      setError('Describe the acquisition source when Other is selected.')
      return
    }
    if ((locationMode === 'room' && !input.roomId) || (locationMode === 'other' && otherLocation.length < 2)) {
      setError('Choose a room or specify another location.')
      return
    }
    if (input.valuePhp !== null && (!Number.isFinite(input.valuePhp) || input.valuePhp < 0)) {
      setError('Enter a valid asset value.')
      return
    }
    onSave(input)
  }

  const categories = reference.categories
  return (
    <Dialog close={onClose} title={asset ? `Edit ${asset.assetTag}` : 'Register asset'}>
      <form className="space-y-4 p-5" onSubmit={submit}>
        {error && <p className="rounded-md bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Asset name" required><input className={inputClass()} defaultValue={asset?.name ?? ''} maxLength={160} minLength={2} name="name" required /></Field>
          <Field label="Asset category" required><select className={inputClass()} onChange={(event) => setCategoryKey(event.target.value)} required value={categoryKey}><option value="">Select category</option>{categories.map((category) => <option key={category.categoryKey} value={category.categoryKey}>{category.displayName}</option>)}</select></Field>
          {categoryKey === 'other' && <Field label="Specify category" required><input className={inputClass()} defaultValue={asset?.categoryOtherDetail ?? ''} maxLength={100} minLength={2} name="categoryOtherDetail" required /></Field>}
          <Field label="Serial number"><input className={inputClass()} defaultValue={asset?.serialNumber ?? ''} maxLength={120} name="serialNumber" /></Field>
          <Field label="Brand"><input className={inputClass()} defaultValue={asset?.brand ?? ''} maxLength={100} name="brand" /></Field>
          <Field label="Model"><input className={inputClass()} defaultValue={asset?.model ?? ''} maxLength={100} name="model" /></Field>
          <Field label="Acquisition method" required><select className={inputClass()} onChange={(event) => setAcquisitionMethod(event.target.value as AssetInput['acquisitionMethod'])} value={acquisitionMethod}><option value="purchased">Purchased</option><option value="donated">Donated</option><option value="other">Other</option></select></Field>
          {acquisitionMethod === 'other' && <Field label="Specify acquisition source" required><input className={inputClass()} defaultValue={asset?.acquisitionOtherDetail ?? ''} maxLength={100} minLength={2} name="acquisitionOtherDetail" required /></Field>}
          <Field label="Acquisition date" required><input className={inputClass()} defaultValue={asset?.acquiredOn.slice(0, 10) ?? today()} max={today()} name="acquiredOn" required type="date" /></Field>
          <Field label="Value (PHP)"><input className={inputClass()} defaultValue={asset?.valuePhp ?? ''} min="0" name="valuePhp" step="0.01" type="number" /></Field>
          <Field label="Warranty until"><input className={inputClass()} defaultValue={asset?.warrantyUntil?.slice(0, 10) ?? ''} min={asset?.acquiredOn.slice(0, 10) ?? undefined} name="warrantyUntil" type="date" /></Field>
          <Field label="Asset condition" required><select className={inputClass()} defaultValue={asset?.condition ?? 'good'} name="condition" required><option value="good">Good</option><option value="fair">Fair</option><option value="poor">Poor</option></select></Field>
          <Field label="Location type" required><select className={inputClass()} onChange={(event) => setLocationMode(event.target.value)} value={locationMode}><option value="room">Room</option><option value="other">Other location</option></select></Field>
          {locationMode === 'room' ? (
            <Field label="Room" required><select className={inputClass()} defaultValue={asset?.roomId ?? ''} name="roomId" required><option value="">Select room</option>{reference.rooms.map((room) => <option key={room.id} value={room.id}>{room.roomCode} · {room.location}</option>)}</select></Field>
          ) : (
            <Field label="Specify location" required><input className={inputClass()} defaultValue={asset?.otherLocation ?? ''} maxLength={120} minLength={2} name="otherLocation" required /></Field>
          )}
          <Field label="Assigned resident (optional)"><select className={inputClass()} defaultValue={asset?.residentId ?? ''} name="residentId"><option value="">Not assigned to a resident</option>{reference.residents.map((resident) => <option key={resident.id} value={resident.id}>{resident.fullName}</option>)}</select></Field>
        </div>
        <Field label="Notes"><textarea className={`${inputClass()} min-h-20 py-2`} defaultValue={asset?.notes ?? ''} maxLength={2000} name="notes" /></Field>
        <footer className="flex justify-end gap-2 border-t border-rose-100 pt-4">
          <button className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold" onClick={onClose} type="button">Cancel</button>
          <button className="min-h-10 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={busy} type="submit">{busy ? 'Saving…' : asset ? 'Save changes' : 'Register asset'}</button>
        </footer>
      </form>
    </Dialog>
  )
}

function AssetDetailDialog({
  detail,
  canEdit,
  busy,
  onClose,
  onEdit,
  onChangeStatus,
}: {
  detail: AssetDetail
  canEdit: boolean
  busy: boolean
  onClose: () => void
  onEdit: () => void
  onChangeStatus: (status: 'in_service' | 'out_of_service' | 'disposed', reason: string) => void
}) {
  const [statusDialog, setStatusDialog] = useState<'in_service' | 'out_of_service' | 'disposed' | null>(null)
  const asset = detail.asset
  function submitStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!statusDialog) return
    const data = new FormData(event.currentTarget)
    const reason = String(data.get('reason')).trim()
    if (reason.length < 2) return
    if (statusDialog === 'disposed' && !window.confirm(`Confirm disposal of ${asset.assetTag} (${asset.name})? This record will be retained and cannot be reactivated.`)) return
    onChangeStatus(statusDialog, reason)
    setStatusDialog(null)
  }
  const canReturnToService = asset.status === 'out_of_service'
  return (
    <Dialog close={onClose} title={`${asset.assetTag} · ${asset.name}`} wide>
      <div className="space-y-5 p-5">
        <section className="grid gap-4 rounded-lg border border-rose-100 bg-rose-50/50 p-4 sm:grid-cols-3">
          <div><p className="text-[11px] text-stone-500">Category</p><p className="mt-1 text-sm font-semibold">{asset.category}</p></div>
          <div><p className="text-[11px] text-stone-500">Status</p><div className="mt-1"><AssetBadge status={asset.status} /></div></div>
          <div><p className="text-[11px] text-stone-500">Condition</p><p className="mt-1 text-sm font-semibold capitalize">{asset.condition}</p></div>
          <div><p className="text-[11px] text-stone-500">Location</p><p className="mt-1 text-sm font-semibold">{asset.roomCode ?? asset.otherLocation ?? '—'}</p></div>
          <div><p className="text-[11px] text-stone-500">Assigned resident</p><p className="mt-1 text-sm font-semibold">{asset.residentName ?? '—'}</p></div>
          <div><p className="text-[11px] text-stone-500">Acquired</p><p className="mt-1 text-sm font-semibold">{dateLabel(asset.acquiredOn)}</p></div>
          <div><p className="text-[11px] text-stone-500">Acquisition</p><p className="mt-1 text-sm font-semibold capitalize">{asset.acquisitionMethod === 'other' ? asset.acquisitionOtherDetail : asset.acquisitionMethod}</p></div>
          <div><p className="text-[11px] text-stone-500">Value</p><p className="mt-1 text-sm font-semibold">{asset.valuePhp === null ? '—' : `₱${Number(asset.valuePhp).toLocaleString()}`}</p></div>
          <div><p className="text-[11px] text-stone-500">Warranty until</p><p className="mt-1 text-sm font-semibold">{dateLabel(asset.warrantyUntil)}</p></div>
          <div><p className="text-[11px] text-stone-500">Brand / model</p><p className="mt-1 text-sm font-semibold">{[asset.brand, asset.model].filter(Boolean).join(' · ') || '—'}</p></div>
          <div><p className="text-[11px] text-stone-500">Serial number</p><p className="mt-1 text-sm font-semibold">{asset.serialNumber ?? '—'}</p></div>
          <div><p className="text-[11px] text-stone-500">Notes</p><p className="mt-1 text-sm font-semibold">{asset.notes ?? '—'}</p></div>
        </section>

        {canEdit && asset.status !== 'disposed' && (
          <div className="flex flex-wrap gap-2">
            <button className="inline-flex items-center gap-1 rounded-md border border-stone-300 px-3 py-2 text-xs font-semibold text-wine-900 hover:bg-rose-50" onClick={onEdit} type="button"><Pencil size={13} /> Edit asset</button>
            {asset.status === 'in_service' && <button className="rounded-md border border-amber-300 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-50" onClick={() => setStatusDialog('out_of_service')} type="button">Mark out of service</button>}
            {canReturnToService && <button className="rounded-md border border-emerald-300 px-3 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50" onClick={() => setStatusDialog('in_service')} type="button">Return to service</button>}
            {asset.status === 'under_maintenance' && <p className="inline-flex items-center gap-2 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900"><AlertTriangle size={14} /> Complete the linked maintenance task before returning this asset to service.</p>}
            {(asset.status === 'in_service' || asset.status === 'out_of_service') && <button className="rounded-md border border-red-300 px-3 py-2 text-xs font-semibold text-red-800 hover:bg-red-50" onClick={() => setStatusDialog('disposed')} type="button">Dispose asset</button>}
          </div>
        )}

        <section className="overflow-hidden rounded-lg border border-rose-100">
          <header className="border-b border-rose-100 bg-rose-50 px-4 py-3"><h3 className="text-sm font-bold">Maintenance history</h3></header>
          <div className="overflow-x-auto"><table className="w-full min-w-[700px] text-left text-xs"><thead className="text-stone-600"><tr>{['Task', 'Type', 'Due', 'Status', 'Assigned to', 'Completion note'].map((label) => <th className="px-3 py-2 font-semibold" key={label}>{label}</th>)}</tr></thead><tbody>
            {detail.tasks.map((task, index) => <tr className="border-t border-rose-100" key={String(task.id ?? index)}><td className="px-3 py-2">{String(task.taskCode ?? '')} · {String(task.title ?? '')}</td><td className="px-3 py-2 capitalize">{String(task.taskType ?? '').replaceAll('_', ' ')}</td><td className="px-3 py-2">{dateLabel(String(task.dueOn ?? ''))}</td><td className="px-3 py-2 capitalize">{String(task.status ?? '').replaceAll('_', ' ')}</td><td className="px-3 py-2">{String(task.assignedName ?? '—')}</td><td className="px-3 py-2">{String(task.completionNote ?? '—')}</td></tr>)}
            {detail.tasks.length === 0 && <tr><td className="px-3 py-6 text-center text-stone-500" colSpan={6}>No linked maintenance tasks.</td></tr>}
          </tbody></table></div>
        </section>
        <section className="overflow-hidden rounded-lg border border-rose-100">
          <header className="border-b border-rose-100 bg-rose-50 px-4 py-3"><h3 className="text-sm font-bold">Status history</h3></header>
          <div className="divide-y divide-rose-100">{detail.history.map((entry, index) => <div className="flex flex-wrap justify-between gap-2 px-4 py-3 text-xs" key={`${String(entry.createdAt ?? '')}-${index}`}><div><strong className="capitalize">{String(entry.previousStatus ?? 'Registered').replaceAll('_', ' ')} → {String(entry.newStatus ?? '').replaceAll('_', ' ')}</strong><p className="mt-1 text-stone-500">{String(entry.note ?? '')}</p></div><div className="text-right text-stone-500">{dateLabel(String(entry.createdAt ?? ''))}<p>{String(entry.changedBy ?? '')}</p></div></div>)}{detail.history.length === 0 && <p className="p-5 text-sm text-stone-500">No status changes recorded.</p>}</div>
        </section>
      </div>
      {statusDialog && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4">
          <section aria-labelledby="status-change-title" aria-modal="true" className="w-full max-w-lg rounded-xl bg-white p-5 shadow-xl" role="dialog">
            <h3 className="font-bold" id="status-change-title">{statusDialog === 'disposed' ? 'Confirm asset disposal' : statusDialog === 'out_of_service' ? 'Mark out of service' : 'Return to service'}</h3>
            <p className="mt-2 text-sm text-stone-600">{statusDialog === 'disposed' ? 'Disposal is permanent. The asset and its history will be retained.' : 'Provide a reason for this status change.'}</p>
            <form className="mt-4 space-y-4" onSubmit={submitStatus}>
              <Field label="Reason" required><textarea autoFocus className={`${inputClass()} min-h-24 py-2`} maxLength={1000} minLength={2} name="reason" required /></Field>
              <footer className="flex justify-end gap-2">
                <button className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold" onClick={() => setStatusDialog(null)} type="button">Cancel</button>
                <button className={`min-h-10 rounded-md px-4 text-sm font-semibold text-white disabled:opacity-60 ${statusDialog === 'disposed' ? 'bg-red-800' : 'bg-wine-900'}`} disabled={busy} type="submit">{busy ? 'Saving…' : statusDialog === 'disposed' ? 'Dispose asset' : 'Confirm status'}</button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </Dialog>
  )
}

export default function AssetManagementPage() {
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [permissions, setPermissions] = useState<string[]>([])
  const [reference, setReference] = useState<AssetReference | null>(null)
  const [categories, setCategories] = useState<AssetCategory[]>([])
  const [assets, setAssets] = useState<AssetRecord[]>([])
  const [summary, setSummary] = useState({ assetsInUse: 0, inService: 0, underMaintenance: 0, outOfService: 0, disposed: 0 })
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<AssetStatus | ''>('')
  const [dialog, setDialog] = useState<AssetDialog>(undefined)
  const [detail, setDetail] = useState<AssetDetail | null>(null)
  const [feedback, setFeedback] = useState('')
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)
  const canEdit = permissions.includes('assets.manage')

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    let active = true
    async function initialize() {
      try {
        const restored = await restoreAuthSession()
        if (!active) return
        if (!restored || restored.context !== 'mis') {
          window.location.assign('/mis/login')
          return
        }
        setSession(restored)
        const grantedPermissions = await getStaffPermissions()
        if (!grantedPermissions.includes('assets.view')) {
          setPageState('forbidden')
          return
        }
        setPermissions(grantedPermissions)
        const referenceData = grantedPermissions.includes('assets.manage')
          ? await getAssetReference()
          : null
        const categoryData = referenceData?.categories ?? await listAssetCategories()
        if (active) {
          setReference(referenceData)
          setCategories(categoryData)
        }
      } catch (error) {
        if (active) {
          setLoadError(error instanceof Error ? error.message : 'Asset access could not be initialized.')
          setPageState('error')
        }
      }
    }
    void initialize()
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!session) return
    let active = true
    async function load() {
      try {
        setLoadError('')
        const result = await listAssets({
          q: debouncedSearch.trim() || undefined,
          category: categoryFilter || undefined,
          status: statusFilter || undefined,
        })
        if (active) {
          setAssets(result.assets)
          setSummary(result.summary)
          setCategories(result.categories.map((category) => ({ categoryKey: category.categoryKey, displayName: category.category })))
          setPageState('ready')
        }
      } catch (error) {
        if (!active) return
        setLoadError(error instanceof Error ? error.message : 'Asset records could not be loaded.')
        setPageState('error')
      }
    }
    void load()
    return () => { active = false }
  }, [session, debouncedSearch, categoryFilter, statusFilter, refreshKey])

  async function handleSignOut() {
    try {
      await signOut()
      window.location.assign('/mis/login')
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Sign out could not be completed.')
    }
  }

  async function saveAsset(input: AssetInput) {
    setBusy(true)
    setFeedback('')
    try {
      const result = dialog ? await updateAsset(dialog.id, input) : await createAsset(input)
      setFeedback(dialog ? 'The asset record was updated.' : `Asset ${result.asset.assetTag} was registered.`)
      setDialog(undefined)
      setRefreshKey((key) => key + 1)
      if (detail) setDetail(await getAsset(detail.asset.id))
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'The asset record could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  async function changeStatus(status: 'in_service' | 'out_of_service' | 'disposed', reason: string) {
    if (!detail) return
    setBusy(true)
    setFeedback('')
    try {
      await updateAssetStatus(detail.asset.id, status, reason)
      setFeedback(`Asset status changed to ${statusLabels[status]}.`)
      const fresh = await getAsset(detail.asset.id)
      setDetail(fresh)
      setRefreshKey((key) => key + 1)
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'The asset status could not be changed.')
    } finally {
      setBusy(false)
    }
  }

  async function openDetail(id: string) {
    setFeedback('')
    setBusy(true)
    try {
      setDetail(await getAsset(id))
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Asset details could not be loaded.')
    } finally {
      setBusy(false)
    }
  }

  const activeCategories = useMemo(() => categories, [categories])

  if (pageState === 'loading') {
    return <MisPageLoading activeItem="asset-management" breadcrumbs={['Business Operations', 'Inventory Management', 'Asset Management']} label="Loading asset management" onSignOut={() => void handleSignOut()} session={session} />
  }

  if (pageState === 'forbidden') {
    return <MisLayout activeItem="asset-management" breadcrumbs={['Business Operations', 'Inventory Management', 'Asset Management']} onSignOut={() => void handleSignOut()} session={session!}><section className="rounded-xl border border-rose-100 bg-white p-8"><h1 className="text-xl font-bold">Access restricted</h1><p className="mt-2 text-sm text-stone-600">Your assigned permissions do not include asset access.</p></section></MisLayout>
  }

  if (pageState === 'error') {
    return <MisLayout activeItem="asset-management" breadcrumbs={['Business Operations', 'Inventory Management', 'Asset Management']} onSignOut={() => void handleSignOut()} session={session!}><section className="rounded-xl border border-red-200 bg-white p-6"><h1 className="font-bold text-red-800">Asset management could not be loaded</h1><p className="mt-2 text-sm text-stone-600">{loadError}</p><button className="mt-4 rounded-md bg-wine-900 px-4 py-2 text-sm font-semibold text-white" onClick={() => setRefreshKey((key) => key + 1)} type="button">Try again</button></section></MisLayout>
  }

  return (
    <MisLayout activeItem="asset-management" breadcrumbs={['Business Operations', 'Inventory Management', 'Asset Management']} onSignOut={() => void handleSignOut()} session={session!}>
      <div className="mx-auto max-w-[1500px] space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div><p className="text-[10px] font-bold uppercase tracking-[0.12em] text-wine-900">Business operations</p><h1 className="mt-1 text-2xl font-bold text-ink">Asset Management</h1><p className="mt-1 max-w-3xl text-sm text-stone-600">Track durable equipment and property separately from consumable supply inventory.</p></div>
          <div className="flex gap-2">
            <button className="inline-flex min-h-10 items-center gap-2 rounded-md border border-stone-300 bg-white px-3 text-sm font-semibold text-wine-900 hover:bg-rose-50" onClick={() => setRefreshKey((key) => key + 1)} type="button"><RefreshCw size={15} /> Refresh</button>
            {canEdit && <button className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-3 text-sm font-semibold text-white" onClick={() => setDialog(null)} type="button"><Plus size={15} /> Register asset</button>}
          </div>
        </header>
        <Feedback value={feedback} />
        <section className="grid overflow-hidden rounded-lg border border-rose-100 bg-white sm:grid-cols-2 xl:grid-cols-5">
          <AssetMetric label="Assets in use" value={summary.assetsInUse} />
          <AssetMetric label="In service" value={summary.inService} />
          <AssetMetric label="Under maintenance" value={summary.underMaintenance} />
          <AssetMetric label="Out of service" value={summary.outOfService} />
          <AssetMetric label="Disposed records" value={summary.disposed} />
        </section>
        <PieChart
          description="Current count of asset records by lifecycle status."
          items={[
            { label: 'In service', value: summary.inService, color: '#166534' },
            { label: 'Under maintenance', value: summary.underMaintenance, color: '#a16207' },
            { label: 'Out of service', value: summary.outOfService, color: '#b91c1c' },
            { label: 'Disposed', value: summary.disposed, color: '#78716c' },
          ]}
          title="Asset status"
        />
        <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
          <div className="flex flex-wrap items-center gap-2 border-b border-rose-100 p-3">
            <label className="relative min-w-48 flex-1 sm:max-w-72"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" size={15} /><input aria-label="Search assets" className={`${inputClass()} w-full pl-9`} onChange={(event) => setSearch(event.target.value)} placeholder="Search name, tag or serial" value={search} /></label>
            <select aria-label="Asset category" className={inputClass()} onChange={(event) => setCategoryFilter(event.target.value)} value={categoryFilter}><option value="">All categories</option>{activeCategories.map((category) => <option key={category.categoryKey} value={category.categoryKey}>{category.displayName}</option>)}</select>
            <select aria-label="Asset status" className={inputClass()} onChange={(event) => setStatusFilter(event.target.value as AssetStatus | '')} value={statusFilter}><option value="">All statuses</option>{Object.entries(statusLabels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1000px] text-left text-xs">
              <thead className="bg-rose-50 text-stone-600"><tr>{['Asset tag', 'Asset', 'Category', 'Location', 'Resident', 'Condition', 'Status', 'Acquired', ''].map((header) => <th className="px-3 py-3 font-semibold" key={header}>{header}</th>)}</tr></thead>
              <tbody>
                {assets.map((asset) => <tr className="border-t border-rose-100" key={asset.id}><td className="px-3 py-3 font-semibold">{asset.assetTag}</td><td className="px-3 py-3"><button className="text-left font-semibold text-wine-900 hover:underline" onClick={() => void openDetail(asset.id)} type="button">{asset.name}</button><span className="block text-stone-500">{[asset.brand, asset.model].filter(Boolean).join(' · ') || asset.serialNumber || '—'}</span></td><td className="px-3 py-3">{asset.category}</td><td className="px-3 py-3">{asset.roomCode ?? asset.otherLocation ?? '—'}</td><td className="px-3 py-3">{asset.residentName ?? '—'}</td><td className="px-3 py-3 capitalize">{asset.condition}</td><td className="px-3 py-3"><AssetBadge status={asset.status} /></td><td className="px-3 py-3">{dateLabel(asset.acquiredOn)}</td><td className="px-3 py-3"><button aria-label={`View ${asset.assetTag}`} className="rounded border border-stone-300 px-2 py-1.5 font-semibold text-wine-900 hover:bg-rose-50" onClick={() => void openDetail(asset.id)} type="button">View</button></td></tr>)}
                {assets.length === 0 && <tr><td className="px-4 py-12 text-center text-stone-500" colSpan={9}>No assets match these filters.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
        <p className="text-xs text-stone-500">Asset records and status history are retained. Disposed assets are read-only and cannot be reactivated.</p>
      </div>
      {dialog !== undefined && reference && <AssetForm asset={dialog} reference={reference} busy={busy} onClose={() => setDialog(undefined)} onSave={(input) => void saveAsset(input)} />}
      {detail && <AssetDetailDialog detail={detail} canEdit={canEdit} busy={busy} onClose={() => setDetail(null)} onEdit={() => {
        if (!detail) return
        setDialog(detail.asset)
        setDetail(null)
      }} onChangeStatus={(status, reason) => void changeStatus(status, reason)} />}
    </MisLayout>
  )
}

function AssetMetric({ label, value }: { label: string; value: number }) {
  return <div className="border-b border-rose-100 px-4 py-3 last:border-b-0 sm:border-r sm:last:border-r-0 xl:border-b-0"><p className="text-xs font-medium text-stone-600">{label}</p><p className="mt-1 text-2xl font-bold text-ink">{value}</p></div>
}
