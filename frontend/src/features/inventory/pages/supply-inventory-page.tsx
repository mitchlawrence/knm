import {
  Boxes,
  CalendarClock,
  ClipboardList,
  PackagePlus,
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
import { DonutChart } from '../../mis/components/data-visualizations'
import {
  createMeasurementUnit,
  createSupplyCategory,
  createSupplyItem,
  getInventoryDashboard,
  getInventoryReference,
  getSupplyCatalog,
  listExpiryBatches,
  listInventoryConsumptions,
  listInventoryDeliveries,
  listSupplyItems,
  recordGoodsCheck,
  recordInventoryConsumption,
  recordInventoryDelivery,
  updateMeasurementUnit,
  updateSupplyCategory,
  updateSupplyItem,
  type ConsumptionInput,
  type DeliveryInput,
  type ExpiryBatch,
  type InventoryConsumptionRecord,
  type InventoryDeliveryRecord,
  type InventoryItemInput,
  type InventoryReference,
  type MeasurementUnit,
  type SupplyCategory,
  type SupplyItem,
} from '../api'

type InventoryView = 'dashboard' | 'items' | 'deliveries' | 'consumptions' | 'expiry' | 'catalog'
type PageState = 'loading' | 'ready' | 'forbidden' | 'error'
type ItemDialog = SupplyItem | null | undefined
type CatalogDialog =
  | { kind: 'category'; value?: SupplyCategory }
  | { kind: 'unit'; value?: MeasurementUnit }
  | null

const departments: Array<{ value: ConsumptionInput['department']; label: string }> = [
  { value: 'kitchen', label: 'Kitchen' },
  { value: 'nursing_station', label: 'Nursing station' },
  { value: 'housekeeping', label: 'Housekeeping' },
  { value: 'laundry', label: 'Laundry' },
  { value: 'maintenance', label: 'Maintenance' },
  { value: 'other', label: 'Other' },
]

const pageLinks: Array<{ view: InventoryView; label: string; href: string; icon: typeof Boxes }> = [
  { view: 'dashboard', label: 'Overview', href: '/mis/inventory', icon: Boxes },
  { view: 'items', label: 'Supplies', href: '/mis/inventory/items', icon: ClipboardList },
  { view: 'deliveries', label: 'Stock in', href: '/mis/inventory/deliveries', icon: PackagePlus },
  { view: 'consumptions', label: 'Consumption', href: '/mis/inventory/consumptions', icon: ClipboardList },
  { view: 'expiry', label: 'Expiry & goods checks', href: '/mis/inventory/expiry', icon: CalendarClock },
  { view: 'catalog', label: 'Categories & units', href: '/mis/inventory/catalog', icon: Boxes },
]

function currentDate() {
  const date = new Date()
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

function dateLabel(value: string | null | undefined) {
  if (!value) return '—'
  const date = new Date(`${value.slice(0, 10)}T00:00:00`)
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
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
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/40 p-4" onMouseDown={(event) => {
      if (event.target === event.currentTarget) close()
    }}>
      <section aria-labelledby="inventory-dialog-title" aria-modal="true" className="my-auto max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white shadow-xl" role="dialog">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-rose-100 bg-white px-5 py-4">
          <h2 className="font-bold text-ink" id="inventory-dialog-title">{title}</h2>
          <button aria-label="Close dialog" className="rounded p-1 text-stone-500 hover:bg-rose-50" onClick={close} type="button"><X size={18} /></button>
        </header>
        {children}
      </section>
    </div>
  )
}

function Feedback({ value }: { value: string }) {
  if (!value) return null
  const failure = /could not|cannot|not enough|invalid|failed|unavailable/i.test(value)
  return (
    <div aria-live="polite" className={`rounded-md border px-4 py-3 text-sm ${failure ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
      {value}
    </div>
  )
}

function StatusBadge({ value }: { value: string }) {
  const label = value.replaceAll('_', ' ')
  const style = value === 'out_of_stock' || value === 'expired' || value === 'inactive'
    ? 'bg-red-50 text-red-800'
    : value === 'low' || value === 'expiring_soon' || value === 'near_expiry'
      ? 'bg-amber-50 text-amber-800'
      : 'bg-emerald-50 text-emerald-800'
  return <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize ${style}`}>{label}</span>
}

function Metric({
  label,
  value,
  description,
  danger = false,
}: {
  label: string
  value: number
  description: string
  danger?: boolean
}) {
  return (
    <div className="border-b border-rose-100 px-4 py-3 last:border-b-0 sm:border-r sm:last:border-r-0 xl:border-b-0">
      <p className="text-xs font-medium text-stone-600">{label}</p>
      <p className={`mt-1 text-2xl font-bold ${danger && value > 0 ? 'text-red-700' : 'text-ink'}`}>{value}</p>
      <p className="mt-1 text-xs text-stone-500">{description}</p>
    </div>
  )
}

function InventoryTabs({ active }: { active: InventoryView }) {
  return (
    <nav aria-label="Inventory sections" className="flex gap-1 overflow-x-auto rounded-lg border border-rose-100 bg-white p-1.5">
      {pageLinks.map(({ view, label, href, icon: Icon }) => (
        <a
          aria-current={active === view ? 'page' : undefined}
          className={`inline-flex shrink-0 items-center gap-2 rounded-md px-3 py-2 text-xs font-semibold ${active === view ? 'bg-wine-900 text-white' : 'text-stone-600 hover:bg-rose-50 hover:text-wine-900'}`}
          href={href}
          key={view}
        >
          <Icon size={14} />{label}
        </a>
      ))}
    </nav>
  )
}

function ItemForm({
  item,
  reference,
  busy,
  onClose,
  onSave,
}: {
  item: SupplyItem | null
  reference: InventoryReference
  busy: boolean
  onClose: () => void
  onSave: (input: InventoryItemInput) => void
}) {
  const [categoryKey, setCategoryKey] = useState(item?.categoryKey ?? reference.categories.find((category) => category.active)?.categoryKey ?? '')
  const [status, setStatus] = useState<InventoryItemInput['status']>(item?.status ?? 'active')
  const [error, setError] = useState('')

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const input: InventoryItemInput = {
      name: String(data.get('name')).trim(),
      categoryKey,
      categoryOtherDetail: categoryKey === 'other_supplies' ? String(data.get('categoryOtherDetail')).trim() : null,
      unitKey: String(data.get('unitKey')),
      reorderLevel: Number(data.get('reorderLevel')),
      description: String(data.get('description')).trim(),
      status,
    }
    if (categoryKey === 'other_supplies' && (input.categoryOtherDetail?.length ?? 0) < 2) {
      setError('Describe the supply category.')
      return
    }
    if (!input.unitKey || !Number.isFinite(input.reorderLevel) || input.reorderLevel < 0) {
      setError('Choose a unit and enter a valid reorder level.')
      return
    }
    if (item?.status === 'active' && input.status === 'inactive' && !window.confirm(`Deactivate ${item.itemCode} (${item.name})? The record and stock history will be retained.`)) return
    onSave(input)
  }

  const activeUnits = reference.units.filter((unit) => unit.active || unit.unitKey === item?.unitKey)
  const activeCategories = reference.categories.filter((category) => category.active || category.categoryKey === item?.categoryKey)
  return (
    <Dialog close={onClose} title={item ? `Edit ${item.itemCode}` : 'Register supply item'}>
      <form className="space-y-4 p-5" onSubmit={submit}>
        {error && <p className="rounded bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Supply name" required><input className={inputClass()} maxLength={160} minLength={2} name="name" required defaultValue={item?.name ?? ''} /></Field>
          <Field label="Category" required>
            <select className={inputClass()} onChange={(event) => setCategoryKey(event.target.value)} required value={categoryKey}>
              <option value="">Select category</option>
              {activeCategories.map((category) => <option key={category.categoryKey} value={category.categoryKey}>{category.displayName}</option>)}
            </select>
          </Field>
          {categoryKey === 'other_supplies' && <Field label="Specify supply category" required><input className={inputClass()} maxLength={100} minLength={2} name="categoryOtherDetail" required defaultValue={item?.categoryOtherDetail ?? ''} /></Field>}
          <Field label="Unit of measurement" required>
            <select className={inputClass()} defaultValue={item?.unitKey ?? ''} name="unitKey" required>
              <option value="">Select unit</option>
              {activeUnits.map((unit) => <option key={unit.unitKey} value={unit.unitKey}>{unit.displayName} ({unit.symbol})</option>)}
            </select>
          </Field>
          <Field label="Reorder level" required><input className={inputClass()} defaultValue={item?.reorderLevel ?? '0'} min="0" name="reorderLevel" required step="0.001" type="number" /></Field>
          {item && (
            <Field label="Record status" required>
              <select className={inputClass()} onChange={(event) => setStatus(event.target.value as InventoryItemInput['status'])} value={status}>
                <option value="active">Active</option><option value="inactive">Inactive</option>
              </select>
            </Field>
          )}
        </div>
        <Field label="Description"><textarea className={`${inputClass()} min-h-20 py-2`} defaultValue={item?.description ?? ''} maxLength={1000} name="description" /></Field>
        <footer className="flex justify-end gap-2 border-t border-rose-100 pt-4">
          <button className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold" onClick={onClose} type="button">Cancel</button>
          <button className="min-h-10 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={busy} type="submit">{busy ? 'Saving…' : item ? 'Save changes' : 'Register item'}</button>
        </footer>
      </form>
    </Dialog>
  )
}

function StockEntryDialog({
  kind,
  reference,
  items,
  session,
  busy,
  onClose,
  onSaveDelivery,
  onSaveConsumption,
}: {
  kind: 'delivery' | 'consumption'
  reference: InventoryReference
  items: SupplyItem[]
  session: AuthSession
  busy: boolean
  onClose: () => void
  onSaveDelivery: (input: DeliveryInput) => void
  onSaveConsumption: (input: ConsumptionInput) => void
}) {
  const [lines, setLines] = useState([{ itemId: '', quantity: '1', expiresOn: '', batchNumber: '' }])
  const [error, setError] = useState('')
  const [source, setSource] = useState<DeliveryInput['source']>('purchased')
  const [department, setDepartment] = useState<ConsumptionInput['department']>('kitchen')
  const canExpire = (itemId: string) => {
    const key = items.find((item) => item.id === itemId)?.categoryKey
    return reference.categories.find((category) => category.categoryKey === key)?.tracksExpiry ?? false
  }

  function updateLine(index: number, key: keyof (typeof lines)[number], value: string) {
    setLines((current) => current.map((line, at) => at === index ? { ...line, [key]: value } : line))
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    if (lines.some((line) => !line.itemId || Number(line.quantity) <= 0 || !Number.isFinite(Number(line.quantity)))) {
      setError('Select a supply and enter a positive quantity for every line.')
      return
    }
    if (new Set(lines.map((line) => line.itemId)).size !== lines.length) {
      setError('Each supply item may only appear once on this form.')
      return
    }
    if (lines.some((line) => canExpire(line.itemId) !== Boolean(line.expiresOn))) {
      setError('Enter an expiry date only for categories that track expiry, and provide it for every such supply.')
      return
    }
    if (kind === 'delivery') {
      if (source === 'other' && String(data.get('sourceOtherDetail')).trim().length < 2) {
        setError('Describe the delivery source when Other is selected.')
        return
      }
      onSaveDelivery({
        receivedOn: String(data.get('receivedOn')),
        source,
        sourceOtherDetail: source === 'other' ? String(data.get('sourceOtherDetail')).trim() : null,
        supplierName: String(data.get('supplierName')).trim() || null,
        referenceNumber: String(data.get('referenceNumber')).trim() || null,
        receivedBy: String(data.get('receivedBy')),
        checkedBy: String(data.get('checkedBy')),
        notes: String(data.get('notes')).trim(),
        lines: lines.map((line) => ({
          itemId: line.itemId,
          quantity: Number(line.quantity),
          expiresOn: line.expiresOn || null,
          batchNumber: line.batchNumber.trim() || null,
        })),
      })
      return
    }
    if (department === 'other' && String(data.get('departmentOtherDetail')).trim().length < 2) {
      setError('Describe the department when Other is selected.')
      return
    }
    onSaveConsumption({
      paperFormNumber: String(data.get('paperFormNumber')).trim(),
      issuedOn: String(data.get('issuedOn')),
      department,
      departmentOtherDetail: department === 'other' ? String(data.get('departmentOtherDetail')).trim() : null,
      requestedBy: String(data.get('requestedBy')),
      purpose: String(data.get('purpose')).trim(),
      lines: lines.map((line) => ({ itemId: line.itemId, quantity: Number(line.quantity) })),
    })
  }

  return (
    <Dialog close={onClose} title={kind === 'delivery' ? 'Record supply delivery' : 'Record supply consumption'}>
      <form className="space-y-4 p-5" onSubmit={submit}>
        {error && <p className="rounded bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <div className="grid gap-4 sm:grid-cols-2">
          {kind === 'delivery' ? (
            <>
              <Field label="Date received" required><input className={inputClass()} defaultValue={currentDate()} max={currentDate()} name="receivedOn" required type="date" /></Field>
              <Field label="Source" required>
                <select className={inputClass()} name="source" onChange={(event) => setSource(event.target.value as DeliveryInput['source'])} required value={source}>
                  <option value="purchased">Purchased</option><option value="donated">Donated</option><option value="other">Other</option>
                </select>
              </Field>
              {source === 'other' && <Field label="Other source detail" required><input className={inputClass()} maxLength={100} minLength={2} name="sourceOtherDetail" required /></Field>}
              <Field label="Supplier / donor"><input className={inputClass()} maxLength={160} minLength={2} name="supplierName" /></Field>
              <Field label="Reference number"><input className={inputClass()} maxLength={80} minLength={2} name="referenceNumber" /></Field>
              <Field label="Received by" required>
                <select className={inputClass()} defaultValue={session.staff.id} name="receivedBy" required>
                  {reference.staff.map((staff) => <option key={staff.id} value={staff.id}>{staff.fullName}</option>)}
                </select>
              </Field>
              <Field label="Checked by" required>
                <select className={inputClass()} defaultValue={session.staff.id} name="checkedBy" required>
                  {reference.staff.map((staff) => <option key={staff.id} value={staff.id}>{staff.fullName}</option>)}
                </select>
              </Field>
            </>
          ) : (
            <>
              <Field label="Paper form number" required><input className={inputClass()} maxLength={80} minLength={2} name="paperFormNumber" required /></Field>
              <Field label="Issue date" required><input className={inputClass()} defaultValue={currentDate()} max={currentDate()} name="issuedOn" required type="date" /></Field>
              <Field label="Department" required>
                <select className={inputClass()} onChange={(event) => setDepartment(event.target.value as ConsumptionInput['department'])} value={department} name="department" required>
                  {departments.map((department) => <option key={department.value} value={department.value}>{department.label}</option>)}
                </select>
              </Field>
              <Field label="Requested by" required>
                <select className={inputClass()} defaultValue={session.staff.id} name="requestedBy" required>
                  {reference.staff.map((staff) => <option key={staff.id} value={staff.id}>{staff.fullName}</option>)}
                </select>
              </Field>
              {department === 'other' && <Field label="Specify other department" required><input className={inputClass()} maxLength={100} minLength={2} name="departmentOtherDetail" required /></Field>}
              <Field label="Purpose"><input className={inputClass()} maxLength={240} name="purpose" /></Field>
            </>
          )}
        </div>
        {kind === 'delivery' && <Field label="Notes"><textarea className={`${inputClass()} min-h-16 py-2`} maxLength={1000} name="notes" /></Field>}
        <div className="space-y-3 rounded-lg border border-rose-100 p-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-ink">Supply lines</h3>
            <button className="inline-flex items-center gap-1 text-xs font-semibold text-wine-900" onClick={() => setLines((current) => [...current, { itemId: '', quantity: '1', expiresOn: '', batchNumber: '' }])} type="button"><Plus size={14} /> Add line</button>
          </div>
          {lines.map((line, index) => (
            <div className="grid gap-2 rounded-md bg-rose-50/60 p-3 sm:grid-cols-2 lg:grid-cols-4" key={index}>
              <Field label="Supply item" required>
                <select className={inputClass()} onChange={(event) => updateLine(index, 'itemId', event.target.value)} required value={line.itemId}>
                  <option value="">Select supply</option>
                  {items.map((item) => <option key={item.id} value={item.id}>{item.itemCode} · {item.name}</option>)}
                </select>
              </Field>
              <Field label={`Quantity${items.find((item) => item.id === line.itemId)?.unitSymbol ? ` (${items.find((item) => item.id === line.itemId)?.unitSymbol})` : ''}`} required>
                <input className={inputClass()} min="0.001" onChange={(event) => updateLine(index, 'quantity', event.target.value)} required step="0.001" type="number" value={line.quantity} />
              </Field>
              {kind === 'delivery' && <>
                <Field label="Expiry date">{canExpire(line.itemId) ? <input className={inputClass()} onChange={(event) => updateLine(index, 'expiresOn', event.target.value)} required type="date" value={line.expiresOn} /> : <span className="pt-2 text-xs text-stone-500">Not tracked for this category</span>}</Field>
                <Field label="Batch / lot number"><input className={inputClass()} maxLength={80} minLength={2} onChange={(event) => updateLine(index, 'batchNumber', event.target.value)} value={line.batchNumber} /></Field>
              </>}
              {lines.length > 1 && <button className="justify-self-start text-xs font-semibold text-red-700 hover:underline sm:col-span-2 lg:col-span-4" onClick={() => setLines((current) => current.filter((_, at) => at !== index))} type="button">Remove line</button>}
            </div>
          ))}
        </div>
        <footer className="flex justify-end gap-2 border-t border-rose-100 pt-4">
          <button className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold" onClick={onClose} type="button">Cancel</button>
          <button className="min-h-10 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={busy || items.length === 0} type="submit">{busy ? 'Saving…' : kind === 'delivery' ? 'Record delivery' : 'Record consumption'}</button>
        </footer>
      </form>
    </Dialog>
  )
}

function GoodsCheckDialog({
  batch,
  staff,
  currentStaffId,
  busy,
  onClose,
  onSave,
}: {
  batch: ExpiryBatch
  staff: InventoryReference['staff']
  currentStaffId: string
  busy: boolean
  onClose: () => void
  onSave: (input: { batchId: string; checkedBy: string; condition: 'good' | 'near_expiry' | 'expired' | 'damaged'; physicalCount: number; action: 'no_action' | 'use_first' | 'dispose'; remarks: string }) => void
}) {
  const [condition, setCondition] = useState<'good' | 'near_expiry' | 'expired' | 'damaged'>(batch.lastCondition as 'good' | 'near_expiry' | 'expired' | 'damaged' ?? 'good')
  const [action, setAction] = useState<'no_action' | 'use_first' | 'dispose'>(condition === 'expired' ? 'dispose' : 'no_action')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const physicalCount = Number(data.get('physicalCount'))
    if (!Number.isFinite(physicalCount) || physicalCount < 0) return
    if (action === 'dispose' && physicalCount > 0 && !window.confirm(`Confirm disposal of ${physicalCount} ${batch.unitSymbol} of ${batch.itemName}? This will update the permanent stock ledger.`)) return
    onSave({
      batchId: batch.batchId,
      checkedBy: String(data.get('checkedBy')),
      condition,
      physicalCount,
      action,
      remarks: String(data.get('remarks')).trim(),
    })
  }
  return (
    <Dialog close={onClose} title={`Goods check · ${batch.itemName}`}>
      <form className="space-y-4 p-5" onSubmit={submit}>
        <p className="rounded-md bg-rose-50 p-3 text-sm text-stone-700">Batch {batch.batchNumber ?? 'not specified'} · expiry {dateLabel(batch.expiresOn)} · system quantity {batch.onHand} {batch.unitSymbol}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Physical count" required><input className={inputClass()} defaultValue={batch.onHand} min="0" name="physicalCount" required step="0.001" type="number" /></Field>
          <Field label="Checked by" required><select className={inputClass()} defaultValue={currentStaffId} name="checkedBy" required>{staff.map((person) => <option key={person.id} value={person.id}>{person.fullName}</option>)}</select></Field>
          <Field label="Observed condition" required>
            <select className={inputClass()} onChange={(event) => {
              const next = event.target.value as typeof condition
              setCondition(next)
              if (next === 'expired' || next === 'damaged') setAction('dispose')
            }} value={condition}>
              <option value="good">Good</option><option value="near_expiry">Near expiry</option><option value="expired">Expired</option><option value="damaged">Damaged</option>
            </select>
          </Field>
          <Field label="Action" required>
            <select className={inputClass()} onChange={(event) => setAction(event.target.value as typeof action)} value={action}>
              <option value="no_action">No action</option><option value="use_first">Use first</option><option value="dispose">Dispose</option>
            </select>
          </Field>
        </div>
        <Field label="Remarks"><textarea className={`${inputClass()} min-h-20 py-2`} maxLength={1000} name="remarks" /></Field>
        <footer className="flex justify-end gap-2 border-t border-rose-100 pt-4">
          <button className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold" onClick={onClose} type="button">Cancel</button>
          <button className="min-h-10 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={busy || ((condition === 'expired' || condition === 'damaged') && action !== 'dispose')} type="submit">{busy ? 'Saving…' : 'Save goods check'}</button>
        </footer>
      </form>
    </Dialog>
  )
}

function CatalogFormDialog({
  dialog,
  busy,
  onClose,
  onSaveCategory,
  onSaveUnit,
}: {
  dialog: Exclude<CatalogDialog, null>
  busy: boolean
  onClose: () => void
  onSaveCategory: (key: string | null, input: Omit<SupplyCategory, 'categoryKey' | 'itemCount'>) => void
  onSaveUnit: (key: string | null, input: Omit<MeasurementUnit, 'unitKey' | 'itemCount'>) => void
}) {
  const category = dialog.kind === 'category' ? dialog.value : undefined
  const unit = dialog.kind === 'unit' ? dialog.value : undefined
  const [tracksExpiry, setTracksExpiry] = useState(category?.tracksExpiry ?? false)
  const [measureType, setMeasureType] = useState<MeasurementUnit['measureType']>(unit?.measureType ?? 'count')
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    if (dialog.kind === 'category') {
      const active = data.get('active') === 'on'
      if (category?.active && !active && !window.confirm(`Deactivate category ${category.displayName}? Active items must be moved or deactivated first.`)) return
      onSaveCategory(category?.categoryKey ?? null, {
        displayName: String(data.get('displayName')).trim(),
        description: String(data.get('description')).trim(),
        tracksExpiry,
        expiryAlertDays: tracksExpiry ? Number(data.get('expiryAlertDays')) : null,
        active,
      })
      return
    }
    const active = data.get('active') === 'on'
    if (unit?.active && !active && !window.confirm(`Deactivate unit ${unit.displayName} (${unit.symbol})? Active items must be moved or deactivated first.`)) return
    onSaveUnit(unit?.unitKey ?? null, {
      displayName: String(data.get('displayName')).trim(),
      symbol: String(data.get('symbol')).trim(),
      measureType,
      measureOtherDetail: measureType === 'other' ? String(data.get('measureOtherDetail')).trim() : null,
      active,
    })
  }
  return (
    <Dialog close={onClose} title={`${category || unit ? 'Edit' : 'Add'} ${dialog.kind === 'category' ? 'category' : 'measurement unit'}`}>
      <form className="space-y-4 p-5" onSubmit={submit}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Display name" required><input className={inputClass()} defaultValue={category?.displayName ?? unit?.displayName ?? ''} maxLength={80} minLength={2} name="displayName" required /></Field>
          {dialog.kind === 'category' ? (
            <>
              <Field label="Tracks expiry">
                <select className={inputClass()} onChange={(event) => setTracksExpiry(event.target.value === 'yes')} value={tracksExpiry ? 'yes' : 'no'}><option value="no">No</option><option value="yes">Yes</option></select>
              </Field>
              {tracksExpiry && <Field label="Alert before expiry (days)" required><input className={inputClass()} defaultValue={category?.expiryAlertDays ?? 30} max="365" min="1" name="expiryAlertDays" required type="number" /></Field>}
              <div className="sm:col-span-2"><Field label="Description"><textarea className={`${inputClass()} min-h-20 py-2`} defaultValue={category?.description ?? ''} maxLength={240} name="description" /></Field></div>
            </>
          ) : (
            <>
              <Field label="Unit symbol" required><input className={inputClass()} defaultValue={unit?.symbol ?? ''} maxLength={16} minLength={1} name="symbol" required /></Field>
              <Field label="Measurement type" required>
                <select className={inputClass()} onChange={(event) => setMeasureType(event.target.value as MeasurementUnit['measureType'])} value={measureType}>
                  <option value="weight">Weight</option><option value="volume">Volume</option><option value="count">Count</option><option value="other">Other</option>
                </select>
              </Field>
              {measureType === 'other' && <Field label="Specify measurement type" required><input className={inputClass()} defaultValue={unit?.measureOtherDetail ?? ''} maxLength={80} minLength={2} name="measureOtherDetail" required /></Field>}
            </>
          )}
          <label className="flex items-center gap-2 text-sm sm:col-span-2"><input defaultChecked={category?.active ?? unit?.active ?? true} name="active" type="checkbox" /> Active</label>
        </div>
        <footer className="flex justify-end gap-2 border-t border-rose-100 pt-4">
          <button className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold" onClick={onClose} type="button">Cancel</button>
          <button className="min-h-10 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={busy} type="submit">{busy ? 'Saving…' : 'Save'}</button>
        </footer>
      </form>
    </Dialog>
  )
}

export default function SupplyInventoryPage() {
  const path = window.location.pathname
  const view: InventoryView = path.endsWith('/items')
    ? 'items'
    : path.endsWith('/deliveries')
      ? 'deliveries'
      : path.endsWith('/consumptions')
        ? 'consumptions'
        : path.endsWith('/expiry')
          ? 'expiry'
          : path.endsWith('/catalog')
            ? 'catalog'
            : 'dashboard'
  const categoryFilter = new URLSearchParams(window.location.search).get('category') ?? ''
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [permissions, setPermissions] = useState<string[]>([])
  const [reference, setReference] = useState<InventoryReference | null>(null)
  const [dashboard, setDashboard] = useState<Awaited<ReturnType<typeof getInventoryDashboard>> | null>(null)
  const [items, setItems] = useState<SupplyItem[]>([])
  const [deliveries, setDeliveries] = useState<InventoryDeliveryRecord[]>([])
  const [consumptions, setConsumptions] = useState<InventoryConsumptionRecord[]>([])
  const [batches, setBatches] = useState<ExpiryBatch[]>([])
  const [checks, setChecks] = useState<Array<Record<string, string | number | null>>>([])
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof getSupplyCatalog>> | null>(null)
  const [itemDialog, setItemDialog] = useState<ItemDialog>(undefined)
  const [entryDialog, setEntryDialog] = useState<'delivery' | 'consumption' | null>(null)
  const [checkBatch, setCheckBatch] = useState<ExpiryBatch | null>(null)
  const [catalogDialog, setCatalogDialog] = useState<CatalogDialog>(null)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [includeInactive, setIncludeInactive] = useState(false)
  const [expiryView, setExpiryView] = useState<'needs_attention' | 'expired' | 'expiring_soon' | 'valid' | 'all'>('needs_attention')
  const [feedback, setFeedback] = useState('')
  const [loadError, setLoadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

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
        if (!grantedPermissions.includes('inventory.view')) {
          setPageState('forbidden')
          return
        }
        setPermissions(grantedPermissions)
        const refs = await getInventoryReference()
        if (active) setReference(refs)
      } catch (error) {
        if (active) {
          setLoadError(error instanceof Error ? error.message : 'Inventory access could not be initialized.')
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
        if (view === 'dashboard') setDashboard(await getInventoryDashboard())
        if (view === 'items') {
          const result = await listSupplyItems({
            category: categoryFilter || undefined,
            q: debouncedSearch.trim() || undefined,
            status: includeInactive ? 'all' : 'active',
          })
          if (active) setItems(result.items)
        }
        if (view === 'deliveries') {
          const [deliveryResult, itemResult] = await Promise.all([
            listInventoryDeliveries(),
            listSupplyItems(),
          ])
          if (active) {
            setDeliveries(deliveryResult.deliveries)
            setItems(itemResult.items)
          }
        }
        if (view === 'consumptions') {
          const [consumptionResult, itemResult] = await Promise.all([
            listInventoryConsumptions(),
            listSupplyItems(),
          ])
          if (active) {
            setConsumptions(consumptionResult.consumptions)
            setItems(itemResult.items)
          }
        }
        if (view === 'expiry') {
          const result = await listExpiryBatches(expiryView)
          if (active) {
            setBatches(result.batches)
            setChecks(result.checks)
          }
        }
        if (view === 'catalog') setCatalog(await getSupplyCatalog())
        if (active) setPageState('ready')
      } catch (error) {
        if (!active) return
        if (error instanceof Error && /permission|forbidden|not authorized/i.test(error.message)) {
          setPageState('forbidden')
        } else {
          setLoadError(error instanceof Error ? error.message : 'Inventory data could not be loaded.')
          setPageState('error')
        }
      }
    }
    void load()
    return () => { active = false }
  }, [session, view, categoryFilter, debouncedSearch, includeInactive, expiryView, refreshKey])

  async function signOutFromInventory() {
    try {
      await signOut()
      window.location.assign('/mis/login')
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Sign out could not be completed.')
    }
  }

  async function saveAction(action: () => Promise<unknown>, success: (result: unknown) => string) {
    setBusy(true)
    setFeedback('')
    try {
      const result = await action()
      setFeedback(success(result))
      setItemDialog(undefined)
      setEntryDialog(null)
      setCheckBatch(null)
      setCatalogDialog(null)
      setRefreshKey((key) => key + 1)
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'The inventory change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  const activeItems = useMemo(() => items.filter((item) => item.status === 'active'), [items])
  const currentLabel = pageLinks.find((link) => link.view === view)?.label ?? 'Overview'
  const canManageInventory = permissions.includes('inventory.manage')
  const canRecordConsumption = permissions.includes('inventory.consume')

  if (pageState === 'loading') {
    return <MisPageLoading activeItem="supply-inventory" breadcrumbs={['Business Operations', 'Inventory Management']} label="Loading supply inventory" onSignOut={() => void signOutFromInventory()} session={session} />
  }

  if (pageState === 'forbidden') {
    return <MisLayout activeItem="supply-inventory" breadcrumbs={['Business Operations', 'Inventory Management']} onSignOut={() => void signOutFromInventory()} session={session!}><section className="rounded-xl border border-rose-100 bg-white p-8"><h1 className="text-xl font-bold">Access restricted</h1><p className="mt-2 text-sm text-stone-600">Your assigned permissions do not include supply inventory access.</p></section></MisLayout>
  }

  if (pageState === 'error') {
    return <MisLayout activeItem="supply-inventory" breadcrumbs={['Business Operations', 'Inventory Management']} onSignOut={() => void signOutFromInventory()} session={session!}><section className="rounded-xl border border-red-200 bg-white p-6"><h1 className="font-bold text-red-800">Inventory could not be loaded</h1><p className="mt-2 text-sm text-stone-600">{loadError}</p><button className="mt-4 rounded-md bg-wine-900 px-4 py-2 text-sm font-semibold text-white" onClick={() => setRefreshKey((key) => key + 1)} type="button">Try again</button></section></MisLayout>
  }

  const supplyCategories = reference?.categories.filter((category) => category.active) ?? []

  return (
    <MisLayout activeItem="supply-inventory" breadcrumbs={['Business Operations', 'Inventory Management', currentLabel]} onSignOut={() => void signOutFromInventory()} session={session!}>
      <div className="mx-auto max-w-[1500px] space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-wine-900">Business operations</p>
            <h1 className="mt-1 text-2xl font-bold text-ink">Supply Inventory</h1>
            <p className="mt-1 max-w-3xl text-sm text-stone-600">Food, medicines, toiletries, care products, and other supplies remain categorized separately.</p>
          </div>
          <button className="inline-flex min-h-10 items-center gap-2 rounded-md border border-stone-300 bg-white px-3 text-sm font-semibold text-wine-900 hover:bg-rose-50" onClick={() => setRefreshKey((key) => key + 1)} type="button"><RefreshCw size={15} /> Refresh</button>
        </header>
        <InventoryTabs active={view} />
        <Feedback value={feedback} />

        {view === 'dashboard' && dashboard && (
          <div className="space-y-5">
            <section className="grid overflow-hidden rounded-lg border border-rose-100 bg-white sm:grid-cols-2 xl:grid-cols-5">
              <Metric description="Active supply records" label="Active items" value={dashboard.summary.activeItems} />
              <Metric danger description="At or below reorder level" label="Low stock" value={dashboard.summary.lowStock} />
              <Metric danger description="No usable stock remaining" label="Out of stock" value={dashboard.summary.outOfStock} />
              <Metric danger description="Batches past expiry" label="Expired batches" value={dashboard.summary.expiredBatches} />
              <Metric description="Within category alert window" label="Expiring soon" value={dashboard.summary.expiringSoon} />
            </section>
            <section className="rounded-lg border border-rose-100 bg-white">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-100 px-4 py-3"><div><h2 className="font-semibold text-ink">Supply categories</h2><p className="mt-1 text-xs text-stone-500">Open a category to manage only its supplies.</p></div><a className="rounded-md bg-wine-900 px-3 py-2 text-xs font-semibold text-white" href="/mis/inventory/items">View supplies</a></header>
              <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-5">
                {dashboard.categories.map((category) => <a className="rounded-lg border border-rose-100 p-4 transition hover:border-wine-900 hover:bg-rose-50/50" href={`/mis/inventory/items?category=${encodeURIComponent(category.categoryKey)}`} key={category.categoryKey}><strong className="block text-sm">{category.category}</strong><span className="mt-2 block text-2xl font-bold text-wine-900">{category.itemCount}</span><span className="text-xs text-stone-500">active items</span></a>)}
              </div>
            </section>
            <DonutChart
              description="Number of active supply records in each separate category."
              items={dashboard.categories.map((category) => ({
                label: category.category,
                value: category.itemCount,
              }))}
              title="Active supplies by category"
            />
            <div className="grid gap-5 xl:grid-cols-2">
              <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
                <header className="flex items-center justify-between border-b border-rose-100 px-4 py-3"><h2 className="font-semibold">Stock requiring attention</h2><a className="text-xs font-semibold text-wine-900" href="/mis/inventory/items">All supplies</a></header>
                <div className="divide-y divide-rose-100">
                  {dashboard.lowStockItems.map((item) => <div className="flex items-center justify-between gap-3 px-4 py-3" key={item.id}><div><strong className="block text-sm">{item.name}</strong><span className="text-xs text-stone-500">{item.category} · {item.itemCode}</span></div><div className="text-right"><StatusBadge value={item.stockState} /><p className="mt-1 text-xs text-stone-500">{item.usableOnHand} {item.unitSymbol} on hand</p></div></div>)}
                  {dashboard.lowStockItems.length === 0 && <p className="px-4 py-8 text-sm text-stone-500">No low or out-of-stock supplies.</p>}
                </div>
              </section>
              <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
                <header className="flex items-center justify-between border-b border-rose-100 px-4 py-3"><h2 className="font-semibold">Nearest expiry</h2><a className="text-xs font-semibold text-wine-900" href="/mis/inventory/expiry">Goods checks</a></header>
                <div className="divide-y divide-rose-100">
                  {dashboard.nearestExpiryItems.map((item) => <div className="flex items-center justify-between gap-3 px-4 py-3" key={item.id}><div><strong className="block text-sm">{item.name}</strong><span className="text-xs text-stone-500">{item.category}</span></div><div className="text-right"><strong className="text-sm">{dateLabel(item.nearestExpiry)}</strong><p className="mt-1 text-xs text-stone-500">{item.usableOnHand} {item.unitSymbol}</p></div></div>)}
                  {dashboard.nearestExpiryItems.length === 0 && <p className="px-4 py-8 text-sm text-stone-500">No current batches track expiry.</p>}
                </div>
              </section>
            </div>
          </div>
        )}

        {view === 'items' && (
          <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
            <div className="flex flex-wrap items-center gap-2 border-b border-rose-100 p-3">
              <label className="relative min-w-48 flex-1 sm:max-w-72"><Search className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" size={15} /><input aria-label="Search supplies" className={`${inputClass()} w-full pl-9`} onChange={(event) => setSearch(event.target.value)} placeholder="Search supply or item code" value={search} /></label>
              <select aria-label="Supply category" className={inputClass()} onChange={(event) => window.location.assign(event.target.value ? `/mis/inventory/items?category=${encodeURIComponent(event.target.value)}` : '/mis/inventory/items')} value={categoryFilter}><option value="">All categories</option>{supplyCategories.map((category) => <option key={category.categoryKey} value={category.categoryKey}>{category.displayName}</option>)}</select>
              {canManageInventory && <label className="flex min-h-10 items-center gap-2 px-2 text-xs font-medium text-stone-600"><input checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} type="checkbox" /> Include inactive</label>}
              {canManageInventory && <button className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-3 text-sm font-semibold text-white" onClick={() => setItemDialog(null)} type="button"><Plus size={15} /> New item</button>}
            </div>
            <div className="flex gap-2 overflow-x-auto border-b border-rose-100 px-3 py-2">
              <a className={`shrink-0 rounded px-3 py-1.5 text-xs font-semibold ${!categoryFilter ? 'bg-rose-100 text-wine-900' : 'text-stone-600 hover:bg-rose-50'}`} href="/mis/inventory/items">All categories</a>
              {supplyCategories.map((category) => <a className={`shrink-0 rounded px-3 py-1.5 text-xs font-semibold ${categoryFilter === category.categoryKey ? 'bg-rose-100 text-wine-900' : 'text-stone-600 hover:bg-rose-50'}`} href={`/mis/inventory/items?category=${encodeURIComponent(category.categoryKey)}`} key={category.categoryKey}>{category.displayName}</a>)}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-xs">
                <thead className="bg-rose-50 text-stone-600"><tr>{['Code', 'Supply', 'Category', 'On hand', 'Reorder at', 'Nearest expiry', 'Status', ...(canManageInventory ? [''] : [])].map((header, index) => <th className="px-3 py-3 font-semibold" key={`${header}-${index}`}>{header}</th>)}</tr></thead>
                <tbody>
                  {items.map((item) => <tr className="border-t border-rose-100" key={item.id}><td className="px-3 py-3 font-semibold">{item.itemCode}</td><td className="px-3 py-3"><strong className="block text-ink">{item.name}</strong><span className="text-stone-500">{item.description || '—'}</span></td><td className="px-3 py-3">{item.category}</td><td className="px-3 py-3">{item.usableOnHand} {item.unitSymbol}</td><td className="px-3 py-3">{item.reorderLevel} {item.unitSymbol}</td><td className="px-3 py-3">{dateLabel(item.nearestExpiry)}</td><td className="px-3 py-3"><StatusBadge value={item.status === 'inactive' ? item.status : item.stockState} /></td>{canManageInventory && <td className="px-3 py-3"><button aria-label={`Edit ${item.name}`} className="inline-flex items-center gap-1 rounded border border-stone-300 px-2 py-1.5 font-semibold text-wine-900 hover:bg-rose-50" onClick={() => setItemDialog(item)} type="button"><Pencil size={13} /> Edit</button></td>}</tr>)}
                  {items.length === 0 && <tr><td className="px-4 py-12 text-center text-stone-500" colSpan={canManageInventory ? 8 : 7}>No supply items match these filters.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {view === 'deliveries' && <LogTable title="Supply deliveries" actionLabel={canManageInventory ? 'Record delivery' : undefined} onAction={() => setEntryDialog('delivery')} rows={deliveries.map((delivery) => [delivery.deliveryCode, dateLabel(delivery.receivedOn), delivery.source === 'other' ? delivery.sourceOtherDetail ?? 'Other' : delivery.source, delivery.supplierName ?? '—', `${delivery.lineCount} line(s)`, delivery.receivedBy])} headers={['Delivery', 'Received', 'Source', 'Supplier / donor', 'Items', 'Received by']} empty="No deliveries have been recorded." />}
        {view === 'consumptions' && <LogTable title="Supply consumption forms" actionLabel={canRecordConsumption ? 'Record consumption' : undefined} onAction={() => setEntryDialog('consumption')} rows={consumptions.map((record) => [record.consumptionCode, record.paperFormNumber, dateLabel(record.issuedOn), record.department === 'other' ? record.departmentOtherDetail ?? 'Other' : record.department.replaceAll('_', ' '), `${record.lineCount} line(s)`, record.requestedBy])} headers={['Record', 'Paper form', 'Issued', 'Department', 'Items', 'Requested by']} empty="No consumption forms have been recorded." />}

        {view === 'expiry' && (
          <div className="space-y-5">
            <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-rose-100 px-4 py-3"><div><h2 className="font-semibold">Expiry monitoring & goods checks</h2><p className="mt-1 text-xs text-stone-500">Expired and damaged goods must be reconciled as disposed; all quantity changes are retained in the inventory ledger.</p></div><select aria-label="Expiry status filter" className={inputClass()} onChange={(event) => setExpiryView(event.target.value as typeof expiryView)} value={expiryView}><option value="needs_attention">Needs attention</option><option value="expired">Expired</option><option value="expiring_soon">Expiring soon</option><option value="valid">Within date</option><option value="all">All stock</option></select></header>
              <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-xs"><thead className="bg-rose-50 text-stone-600"><tr>{['Supply', 'Category', 'Batch', 'Expires', 'Quantity', 'Last check', 'Status', ''].map((header) => <th className="px-3 py-3 font-semibold" key={header}>{header}</th>)}</tr></thead><tbody>
                {batches.map((batch) => <tr className="border-t border-rose-100" key={batch.batchId}><td className="px-3 py-3"><strong className="block">{batch.itemName}</strong><span className="text-stone-500">{batch.itemCode}</span></td><td className="px-3 py-3">{batch.category}</td><td className="px-3 py-3">{batch.batchNumber ?? '—'}</td><td className="px-3 py-3">{dateLabel(batch.expiresOn)}</td><td className="px-3 py-3">{batch.onHand} {batch.unitSymbol}</td><td className="px-3 py-3">{batch.lastCheckedAt ? `${dateLabel(batch.lastCheckedAt)} · ${batch.lastCheckedBy ?? ''}` : 'Not checked'}</td><td className="px-3 py-3"><StatusBadge value={batch.status} /></td>{canManageInventory && <td className="px-3 py-3"><button className="rounded border border-stone-300 px-2 py-1.5 font-semibold text-wine-900 hover:bg-rose-50" onClick={() => setCheckBatch(batch)} type="button">Goods check</button></td>}</tr>)}
                {batches.length === 0 && <tr><td className="px-4 py-12 text-center text-stone-500" colSpan={8}>No batches match this expiry filter.</td></tr>}
              </tbody></table></div>
            </section>
            <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
              <header className="border-b border-rose-100 px-4 py-3"><h2 className="font-semibold">Recent goods checks</h2></header>
              <div className="overflow-x-auto"><table className="w-full min-w-[800px] text-left text-xs"><thead className="bg-rose-50 text-stone-600"><tr>{['Checked', 'Supply', 'Batch expiry', 'Condition', 'Physical count', 'Action', 'Checked by'].map((header) => <th className="px-3 py-3 font-semibold" key={header}>{header}</th>)}</tr></thead><tbody>
                {checks.map((check) => <tr className="border-t border-rose-100" key={String(check.id)}><td className="px-3 py-3">{dateLabel(String(check.checkedAt ?? ''))}</td><td className="px-3 py-3">{String(check.itemName ?? '')}</td><td className="px-3 py-3">{dateLabel(String(check.expiresOn ?? ''))}</td><td className="px-3 py-3"><StatusBadge value={String(check.condition ?? '')} /></td><td className="px-3 py-3">{String(check.physicalCount ?? '')} {String(check.unitSymbol ?? '')}</td><td className="px-3 py-3">{String(check.action ?? '').replaceAll('_', ' ')}</td><td className="px-3 py-3">{String(check.checkedBy ?? '')}</td></tr>)}
                {checks.length === 0 && <tr><td className="px-4 py-8 text-center text-stone-500" colSpan={7}>No goods checks have been recorded.</td></tr>}
              </tbody></table></div>
            </section>
          </div>
        )}

        {view === 'catalog' && catalog && (
          <div className="grid gap-5 xl:grid-cols-2">
            <CatalogTable canManage={canManageInventory} title="Supply categories" rows={catalog.categories.map((category) => ({ id: category.categoryKey, name: category.displayName, detail: `${category.itemCount} active item(s) · ${category.tracksExpiry ? `expiry alert ${category.expiryAlertDays} days` : 'expiry not tracked'}`, active: category.active }))} onAdd={() => setCatalogDialog({ kind: 'category' })} onEdit={(id) => {
              const category = catalog.categories.find((entry) => entry.categoryKey === id)
              if (category) setCatalogDialog({ kind: 'category', value: category })
            }} />
            <CatalogTable canManage={canManageInventory} title="Measurement units" rows={catalog.units.map((unit) => ({ id: unit.unitKey, name: `${unit.displayName} (${unit.symbol})`, detail: `${unit.itemCount} active item(s) · ${unit.measureType === 'other' ? unit.measureOtherDetail : unit.measureType}`, active: unit.active }))} onAdd={() => setCatalogDialog({ kind: 'unit' })} onEdit={(id) => {
              const unit = catalog.units.find((entry) => entry.unitKey === id)
              if (unit) setCatalogDialog({ kind: 'unit', value: unit })
            }} />
          </div>
        )}
      </div>

      {canManageInventory && itemDialog !== undefined && reference && <ItemForm item={itemDialog} reference={reference} busy={busy} onClose={() => setItemDialog(undefined)} onSave={(input) => void saveAction(
        () => itemDialog ? updateSupplyItem(itemDialog.id, input) : createSupplyItem(input),
        (result) => {
          const record = result as { item?: { itemCode: string } }
          return itemDialog ? 'The supply record was updated.' : `Supply item ${record.item?.itemCode ?? ''} was registered.`
        },
      )} />}
      {entryDialog && reference && ((entryDialog === 'delivery' && canManageInventory) || (entryDialog === 'consumption' && canRecordConsumption)) && <StockEntryDialog kind={entryDialog} reference={reference} items={activeItems.length ? activeItems : (view === 'deliveries' || view === 'consumptions' ? items.filter((item) => item.status === 'active') : [])} session={session!} busy={busy} onClose={() => setEntryDialog(null)} onSaveDelivery={(input) => void saveAction(() => recordInventoryDelivery(input), (result) => `Delivery ${(result as { delivery?: { deliveryCode: string } }).delivery?.deliveryCode ?? ''} was recorded.`)} onSaveConsumption={(input) => void saveAction(() => recordInventoryConsumption(input), (result) => `Consumption ${(result as { consumption?: { consumptionCode: string } }).consumption?.consumptionCode ?? ''} was recorded.`)} />}
      {canManageInventory && checkBatch && reference && <GoodsCheckDialog batch={checkBatch} staff={reference.staff} currentStaffId={session!.staff.id} busy={busy} onClose={() => setCheckBatch(null)} onSave={(input) => void saveAction(() => recordGoodsCheck(input), () => 'The goods check and stock reconciliation were recorded.')} />}
      {canManageInventory && catalogDialog && <CatalogFormDialog dialog={catalogDialog} busy={busy} onClose={() => setCatalogDialog(null)} onSaveCategory={(key, input) => void saveAction(() => key ? updateSupplyCategory(key, input) : createSupplyCategory(input), () => key ? 'The category was updated.' : 'The category was added.')} onSaveUnit={(key, input) => void saveAction(() => key ? updateMeasurementUnit(key, input) : createMeasurementUnit(input), () => key ? 'The unit was updated.' : 'The unit was added.')} />}
    </MisLayout>
  )
}

function LogTable({
  title,
  actionLabel,
  headers,
  rows,
  empty,
  onAction,
}: {
  title: string
  actionLabel?: string
  headers: string[]
  rows: string[][]
  empty: string
  onAction: () => void
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
      <header className="flex items-center justify-between border-b border-rose-100 px-4 py-3"><div><h2 className="font-semibold">{title}</h2><p className="mt-1 text-xs text-stone-500">Records are retained for audit and stock reconciliation.</p></div>{actionLabel && <button className="inline-flex min-h-9 items-center gap-2 rounded-md bg-wine-900 px-3 text-xs font-semibold text-white" onClick={onAction} type="button"><Plus size={14} /> {actionLabel}</button>}</header>
      <div className="overflow-x-auto"><table className="w-full min-w-[800px] text-left text-xs"><thead className="bg-rose-50 text-stone-600"><tr>{headers.map((header) => <th className="px-3 py-3 font-semibold" key={header}>{header}</th>)}</tr></thead><tbody>{rows.map((row, index) => <tr className="border-t border-rose-100" key={`${row[0]}-${index}`}>{row.map((cell, cellIndex) => <td className="px-3 py-3 capitalize" key={`${cellIndex}-${cell}`}>{cell}</td>)}</tr>)}{rows.length === 0 && <tr><td className="px-4 py-12 text-center text-stone-500" colSpan={headers.length}>{empty}</td></tr>}</tbody></table></div>
    </section>
  )
}

function CatalogTable({
  title,
  rows,
  canManage,
  onAdd,
  onEdit,
}: {
  title: string
  rows: Array<{ id: string; name: string; detail: string; active: boolean }>
  canManage: boolean
  onAdd: () => void
  onEdit: (id: string) => void
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
      <header className="flex items-center justify-between border-b border-rose-100 px-4 py-3"><h2 className="font-semibold">{title}</h2>{canManage && <button className="inline-flex items-center gap-1 rounded-md bg-wine-900 px-3 py-2 text-xs font-semibold text-white" onClick={onAdd} type="button"><Plus size={14} /> Add</button>}</header>
      <div className="divide-y divide-rose-100">{rows.map((row) => <div className="flex items-center justify-between gap-3 px-4 py-3" key={row.id}><div><strong className="block text-sm">{row.name}</strong><span className="text-xs text-stone-500">{row.detail}</span></div><div className="flex items-center gap-2"><StatusBadge value={row.active ? 'active' : 'inactive'} />{canManage && <button aria-label={`Edit ${row.name}`} className="rounded border border-stone-300 p-2 text-wine-900 hover:bg-rose-50" onClick={() => onEdit(row.id)} type="button"><Pencil size={14} /></button>}</div></div>)}{rows.length === 0 && <p className="p-6 text-sm text-stone-500">No records are available.</p>}</div>
    </section>
  )
}
