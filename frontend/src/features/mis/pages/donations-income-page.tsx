import {
  LoaderCircle,
  Plus,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { Children, useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { getStaffPermissions, restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../components/mis-layout'
import MisPageLoading from '../components/mis-page-loading'
import { LineChart } from '../components/data-visualizations'
import {
  createDonation,
  createDonor,
  createIncome,
  getDonationSummary,
  listDonationReferences,
  listDonations,
  listDonors,
  listGiftChecks,
  listIncome,
  redeemGiftCheck,
  updateDonorStatus,
  voidDonation,
  voidIncome,
  type DonationRecord,
  type DonorRecord,
  type GiftCheckRecord,
  type IncomeRecord,
} from '../operations-api'

type View = 'overview' | 'donations' | 'donors' | 'gift-checks' | 'income'
type Dialog = 'donation' | 'donor' | 'income' | null
type PendingAction =
  | { kind: 'donation'; id: string; label: string }
  | { kind: 'income'; id: string; label: string }
  | { kind: 'donor'; donor: DonorRecord }
  | null

const donationTypeLabels: Record<string, string> = {
  cash: 'Cash',
  cheque: 'Cheque',
  bank_transfer: 'Bank transfer',
  e_wallet: 'E-wallet',
  gift_check: 'Gift check',
  in_kind_goods: 'In-kind goods',
  in_kind_equipment: 'In-kind equipment',
}

function currency(value: string | number | null | undefined) {
  const amount = Number(value ?? 0)
  return new Intl.NumberFormat('en-PH', {
    style: 'currency',
    currency: 'PHP',
    maximumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0)
}

function dateLabel(value: string | null | undefined) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

function Field({
  label,
  required = false,
  hint,
  children,
}: {
  label: string
  required?: boolean
  hint?: string
  children: ReactNode
}) {
  return (
    <label className="grid gap-1.5 text-xs font-semibold text-stone-700">
      <span>{label}{required && <span className="ml-1 text-red-700">*</span>}</span>
      {children}
      {hint && <span className="font-normal text-stone-500">{hint}</span>}
    </label>
  )
}

const inputClass =
  'min-h-10 rounded-md border border-stone-300 bg-white px-3 text-sm text-ink outline-none focus:border-wine-900 focus:ring-1 focus:ring-wine-900'

export default function DonationsIncomePage() {
  const [session, setSession] = useState<AuthSession | null>(null)
  const [canRecord, setCanRecord] = useState(false)
  const [view, setView] = useState<View>('overview')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [pendingAction, setPendingAction] = useState<PendingAction>(null)
  const [summary, setSummary] = useState<Awaited<ReturnType<typeof getDonationSummary>> | null>(null)
  const [donations, setDonations] = useState<DonationRecord[]>([])
  const [donors, setDonors] = useState<DonorRecord[]>([])
  const [giftChecks, setGiftChecks] = useState<GiftCheckRecord[]>([])
  const [income, setIncome] = useState<IncomeRecord[]>([])
  const [references, setReferences] = useState<Array<{ listKey: string; valueKey: string; label: string }>>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [search, setSearch] = useState('')
  const [selectedDonationType, setSelectedDonationType] = useState('cash')
  const [selectedDonorId, setSelectedDonorId] = useState('')

  async function loadData() {
    const [nextSummary, nextDonations, nextDonors, nextGiftChecks, nextIncome, nextReferences] =
      await Promise.all([
        getDonationSummary(),
        listDonations(),
        listDonors('', ''),
        listGiftChecks(),
        listIncome(),
        listDonationReferences(),
      ])
    setSummary(nextSummary)
    setDonations(nextDonations)
    setDonors(nextDonors)
    setGiftChecks(nextGiftChecks)
    setIncome(nextIncome)
    setReferences(nextReferences)
  }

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
        const permissions = await getStaffPermissions()
        if (!permissions.includes('donations.view')) {
          throw new Error('Your assigned permissions do not include donations access.')
        }
        setSession(restoredSession)
        setCanRecord(permissions.includes('donations.manage'))
        await loadData()
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Financial records are unavailable.')
        }
      } finally {
        if (active) setLoading(false)
      }
    }

    void initialize()
    return () => {
      active = false
    }
  }, [])

  async function refresh() {
    setError('')
    try {
      await loadData()
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Financial records could not be refreshed.')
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

  async function handleCreateDonation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSaving(true)
    setError('')
    setNotice('')

    const donationType = String(form.get('donationType') ?? '')
    const localReceivedAt = String(form.get('receivedAt') ?? '')
    const donorId = String(form.get('donorId') ?? '')
    const items = ['in_kind_goods', 'in_kind_equipment'].includes(donationType)
      ? [
          {
            description: String(form.get('itemDescription') ?? ''),
            quantity: Number(form.get('quantity')),
            unitLabel: String(form.get('unitLabel') ?? ''),
            estimatedValuePhp: form.get('estimatedValuePhp')
              ? Number(form.get('estimatedValuePhp'))
              : undefined,
          },
        ]
      : undefined

    const payload: Record<string, unknown> = {
      donorId: donorId || undefined,
      donorName: donorId ? undefined : String(form.get('donorName') ?? ''),
      donationType,
      receivedAt: localReceivedAt ? new Date(localReceivedAt).toISOString() : undefined,
      amountPhp: form.get('amountPhp') ? Number(form.get('amountPhp')) : undefined,
      description: String(form.get('description') ?? ''),
      referenceNumber: String(form.get('referenceNumber') ?? '') || undefined,
      items,
    }

    if (donationType === 'gift_check') {
      payload.giftCheck = {
        checkNumber: String(form.get('checkNumber') ?? '') || undefined,
        issuingBank: String(form.get('issuingBank') ?? '') || undefined,
        expiresOn: String(form.get('expiresOn') ?? '') || undefined,
        notes: String(form.get('giftCheckNotes') ?? '') || undefined,
      }
    }

    try {
      await createDonation(payload)
      await loadData()
      setDialog(null)
      setNotice('Donation record created.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The donation could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  async function handleCreateDonor(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSaving(true)
    setError('')
    try {
      await createDonor({
        displayName: form.get('displayName'),
        donorType: form.get('donorType'),
        email: form.get('email'),
        phone: form.get('phone'),
        address: form.get('address'),
        notes: form.get('notes'),
      })
      await loadData()
      setDialog(null)
      setNotice('Donor record created.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The donor could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  async function handleCreateIncome(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSaving(true)
    setError('')
    try {
      await createIncome({
        categoryKey: form.get('categoryKey'),
        receivedOn: form.get('receivedOn'),
        amountPhp: Number(form.get('amountPhp')),
        sourceName: form.get('sourceName'),
        description: form.get('description'),
      })
      await loadData()
      setDialog(null)
      setNotice('Other income record created.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The income record could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  async function handleConfirmAction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!pendingAction) return
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '')
    setSaving(true)
    setError('')

    try {
      if (pendingAction.kind === 'donation') {
        await voidDonation(pendingAction.id, reason)
      } else if (pendingAction.kind === 'income') {
        await voidIncome(pendingAction.id, reason)
      } else {
        await updateDonorStatus(
          pendingAction.donor.id,
          pendingAction.donor.status === 'active' ? 'deactivated' : 'active',
        )
      }
      await loadData()
      setPendingAction(null)
      setNotice('Record status updated. The record was retained.')
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'The record status could not be changed.')
    } finally {
      setSaving(false)
    }
  }

  async function handleRedeem(id: string) {
    setSaving(true)
    setError('')
    try {
      await redeemGiftCheck(id)
      await loadData()
      setNotice('Gift check marked as redeemed.')
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'The gift check could not be updated.')
    } finally {
      setSaving(false)
    }
  }

  const visibleDonations = useMemo(
    () =>
      donations.filter((record) =>
        [record.donationNumber, record.donorName, record.description]
          .join(' ')
          .toLocaleLowerCase()
          .includes(search.trim().toLocaleLowerCase()),
      ),
    [donations, search],
  )
  const visibleDonors = useMemo(
    () =>
      donors.filter((record) =>
        [record.donorNumber, record.displayName, record.email ?? '']
          .join(' ')
          .toLocaleLowerCase()
          .includes(search.trim().toLocaleLowerCase()),
      ),
    [donors, search],
  )
  const visibleIncome = useMemo(
    () =>
      income.filter((record) =>
        [record.incomeNumber, record.categoryLabel, record.sourceName ?? '', record.description]
          .join(' ')
          .toLocaleLowerCase()
          .includes(search.trim().toLocaleLowerCase()),
      ),
    [income, search],
  )

  if (loading) {
    return <MisPageLoading activeItem="donations" breadcrumbs={['Business Operations', 'Donations & Income']} label="Loading donations and income" onSignOut={() => void handleSignOut()} session={session} />
  }

  if (!session) {
    return <main className="grid min-h-screen place-items-center bg-rose-50 text-sm text-red-800">{error || 'Your session could not be restored.'}</main>
  }

  const tabs: Array<{ key: View; label: string }> = [
    { key: 'overview', label: 'Overview' },
    { key: 'donations', label: 'Donations' },
    { key: 'donors', label: 'Donors' },
    { key: 'gift-checks', label: 'Gift checks' },
    { key: 'income', label: 'Other income' },
  ]
  return (
    <>
      <MisLayout
        activeItem="donations"
        breadcrumbs={['Business Operations', 'Donations & Income']}
        onSignOut={() => void handleSignOut()}
        session={session}
      >
        <section className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">Financial operations</p>
              <h1 className="mt-1 text-2xl font-bold text-ink">Donations & Income</h1>
              <p className="mt-1 max-w-2xl text-sm text-stone-600">Record and monitor monetary, gift-check, and in-kind contributions alongside other Home income.</p>
            </div>
            <div className="flex gap-2">
              <button className="inline-flex min-h-10 items-center gap-2 rounded-md border border-stone-300 bg-white px-3 text-sm font-semibold text-wine-900" onClick={() => void refresh()} type="button">
                <RefreshCw size={15} /> Refresh
              </button>
              {canRecord && (
                <button className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white" onClick={() => { setSelectedDonationType('cash'); setSelectedDonorId(''); setDialog(view === 'income' ? 'income' : view === 'donors' ? 'donor' : 'donation') }} type="button">
                  <Plus size={17} /> {view === 'income' ? 'Add income' : view === 'donors' ? 'Add donor' : 'Record donation'}
                </button>
              )}
            </div>
          </div>

          {error && <p aria-live="polite" className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</p>}
          {notice && <p aria-live="polite" className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">{notice}</p>}

          <nav aria-label="Donations and income sections" className="flex gap-1 overflow-x-auto border-b border-rose-200">
            {tabs.map((tab) => (
              <button className={`shrink-0 border-b-2 px-4 py-3 text-xs font-semibold ${view === tab.key ? 'border-wine-900 text-wine-900' : 'border-transparent text-stone-500'}`} key={tab.key} onClick={() => { setView(tab.key); setSearch('') }} type="button">
                {tab.label}
              </button>
            ))}
          </nav>

          {view === 'overview' && (
            <div className="space-y-5">
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {[
                  ['Donations received', summary?.totals.donationCount ?? '0'],
                  ['Donation value', currency(summary?.totals.donationTotal)],
                  ['This month', currency(summary?.totals.monthTotal)],
                  ['Other income records', income.filter((row) => row.status === 'received').length.toString()],
                ].map(([label, value]) => (
                  <article className="rounded-lg border border-[#f1dddd] bg-white p-4" key={label}>
                    <p className="text-xs font-semibold text-stone-500">{label}</p>
                    <p className="mt-2 text-xl font-bold text-wine-950">{value}</p>
                  </article>
                ))}
              </div>
              <LineChart
                description="Combined value of donations and other income for each month."
                items={(summary?.monthly ?? []).map((month) => ({
                  label: month.month,
                  value: Number(month.donationsPhp) + Number(month.otherIncomePhp),
                }))}
                title="Six-month income trend"
                valueFormatter={(value) =>
                  new Intl.NumberFormat(undefined, {
                    style: 'currency',
                    currency: 'PHP',
                    maximumFractionDigits: 0,
                  }).format(value)
                }
              />
              <div className="grid gap-5 lg:grid-cols-2">
                <section className="rounded-lg border border-[#f1dddd] bg-white">
                  <header className="border-b border-rose-100 px-4 py-3">
                    <h2 className="font-semibold text-wine-950">Recent donations</h2>
                  </header>
                  <div className="divide-y divide-rose-50">
                    {donations.slice(0, 6).map((donation) => (
                      <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm" key={donation.id}>
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-ink">{donation.donorName}</p>
                          <p className="mt-1 text-xs text-stone-500">{donationTypeLabels[donation.donationType]} · {dateLabel(donation.receivedAt)}</p>
                        </div>
                        <p className="shrink-0 font-semibold text-wine-900">{currency(donation.amountPhp)}</p>
                      </div>
                    ))}
                    {donations.length === 0 && <p className="px-4 py-8 text-center text-sm text-stone-500">No donation records yet.</p>}
                  </div>
                </section>
                <section className="rounded-lg border border-[#f1dddd] bg-white">
                  <header className="border-b border-rose-100 px-4 py-3">
                    <h2 className="font-semibold text-wine-950">Six-month financial summary</h2>
                  </header>
                  <div className="divide-y divide-rose-50">
                    {(summary?.monthly ?? []).map((month) => (
                      <div className="grid grid-cols-[1fr_auto_auto] gap-3 px-4 py-3 text-sm" key={month.month}>
                        <span className="font-medium text-stone-700">{month.month}</span>
                        <span className="text-right text-stone-600">Donations {currency(month.donationsPhp)}</span>
                        <span className="text-right font-semibold text-wine-900">{currency(month.otherIncomePhp)}</span>
                      </div>
                    ))}
                  </div>
                </section>
              </div>
            </div>
          )}

          {view === 'donations' && (
            <RecordsTable
              search={search}
              setSearch={setSearch}
              title="Donation history"
              columns={['Donation', 'Donor', 'Type / details', 'Received', 'Amount', 'Status', 'Actions']}
              empty="No donations match the current search."
            >
              {visibleDonations.map((donation) => (
                <tr className="border-t border-rose-100" key={donation.id}>
                  <td className="px-4 py-3 font-mono text-xs">{donation.donationNumber}</td>
                  <td className="px-4 py-3"><p className="font-semibold">{donation.donorName}</p><p className="text-xs text-stone-500">{donation.description}</p></td>
                  <td className="px-4 py-3">{donationTypeLabels[donation.donationType] ?? donation.donationType}{donation.items.length > 0 && <p className="mt-1 text-xs text-stone-500">{donation.items.map((item) => `${item.description} × ${item.quantity} ${item.unitLabel}`).join(', ')}</p>}</td>
                  <td className="px-4 py-3">{dateLabel(donation.receivedAt)}</td>
                  <td className="px-4 py-3 font-semibold">{currency(donation.amountPhp)}</td>
                  <td className="px-4 py-3"><StatusBadge status={donation.status} /></td>
                  <td className="px-4 py-3">{canRecord && donation.status === 'received' && <button className="text-xs font-semibold text-red-800 underline" onClick={() => setPendingAction({ kind: 'donation', id: donation.id, label: donation.donationNumber })} type="button">Void</button>}</td>
                </tr>
              ))}
            </RecordsTable>
          )}

          {view === 'donors' && (
            <RecordsTable
              search={search}
              setSearch={setSearch}
              title="Donor directory"
              columns={['Donor ID', 'Donor', 'Type', 'Contact', 'Status', 'Actions']}
              empty="No donors match the current search."
            >
              {visibleDonors.map((donor) => (
                <tr className="border-t border-rose-100" key={donor.id}>
                  <td className="px-4 py-3 font-mono text-xs">{donor.donorNumber}</td>
                  <td className="px-4 py-3 font-semibold">{donor.displayName}</td>
                  <td className="px-4 py-3 capitalize">{donor.donorType}</td>
                  <td className="px-4 py-3 text-xs">{donor.email || donor.phone || '—'}</td>
                  <td className="px-4 py-3"><StatusBadge status={donor.status} /></td>
                  <td className="px-4 py-3">{canRecord && <button className="text-xs font-semibold text-wine-900 underline" onClick={() => setPendingAction({ kind: 'donor', donor })} type="button">{donor.status === 'active' ? 'Deactivate' : 'Reactivate'}</button>}</td>
                </tr>
              ))}
            </RecordsTable>
          )}

          {view === 'gift-checks' && (
            <RecordsTable
              search={search}
              setSearch={setSearch}
              title="Gift-check register"
              columns={['Donation', 'Donor', 'Check details', 'Expiry', 'Value', 'Status', 'Actions']}
              empty="No gift checks have been recorded."
            >
              {giftChecks.filter((check) => `${check.donationNumber} ${check.donorName} ${check.checkNumber ?? ''}`.toLowerCase().includes(search.toLowerCase())).map((check) => (
                <tr className="border-t border-rose-100" key={check.id}>
                  <td className="px-4 py-3 font-mono text-xs">{check.donationNumber}</td>
                  <td className="px-4 py-3 font-semibold">{check.donorName}</td>
                  <td className="px-4 py-3">{check.checkNumber || '—'}<p className="text-xs text-stone-500">{check.issuingBank || 'Bank not specified'}</p></td>
                  <td className="px-4 py-3">{dateLabel(check.expiresOn)}</td>
                  <td className="px-4 py-3 font-semibold">{currency(check.amountPhp)}</td>
                  <td className="px-4 py-3"><StatusBadge status={check.status} /></td>
                  <td className="px-4 py-3">{canRecord && check.status === 'available' && <button className="text-xs font-semibold text-wine-900 underline disabled:opacity-50" disabled={saving} onClick={() => void handleRedeem(check.id)} type="button">Mark redeemed</button>}</td>
                </tr>
              ))}
            </RecordsTable>
          )}

          {view === 'income' && (
            <RecordsTable
              search={search}
              setSearch={setSearch}
              title="Other income register"
              columns={['Income ID', 'Category', 'Source / details', 'Received', 'Amount', 'Status', 'Actions']}
              empty="No income records match the current search."
            >
              {visibleIncome.map((record) => (
                <tr className="border-t border-rose-100" key={record.id}>
                  <td className="px-4 py-3 font-mono text-xs">{record.incomeNumber}</td>
                  <td className="px-4 py-3">{record.categoryLabel}</td>
                  <td className="px-4 py-3"><p className="font-semibold">{record.sourceName || '—'}</p><p className="text-xs text-stone-500">{record.description}</p></td>
                  <td className="px-4 py-3">{dateLabel(record.receivedOn)}</td>
                  <td className="px-4 py-3 font-semibold">{currency(record.amountPhp)}</td>
                  <td className="px-4 py-3"><StatusBadge status={record.status} /></td>
                  <td className="px-4 py-3">{canRecord && record.status === 'received' && <button className="text-xs font-semibold text-red-800 underline" onClick={() => setPendingAction({ kind: 'income', id: record.id, label: record.incomeNumber })} type="button">Void</button>}</td>
                </tr>
              ))}
            </RecordsTable>
          )}
        </section>
      </MisLayout>

      {dialog && (
        <Dialog
          title={dialog === 'donation' ? 'Record a donation' : dialog === 'donor' ? 'Add donor' : 'Record other income'}
          close={() => setDialog(null)}
        >
          {dialog === 'donation' && (
            <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={(event) => void handleCreateDonation(event)}>
              <Field label="Donor record" hint="If this donor is not listed, enter their name below.">
                <select className={inputClass} name="donorId" onChange={(event) => setSelectedDonorId(event.target.value)} value={selectedDonorId}><option value="">New or one-time donor</option>{donors.filter((donor) => donor.status === 'active').map((donor) => <option key={donor.id} value={donor.id}>{donor.displayName} · {donor.donorNumber}</option>)}</select>
              </Field>
              <Field label="Donor name" required={!selectedDonorId}>
                <input className={inputClass} maxLength={160} minLength={2} name="donorName" required={!selectedDonorId} />
              </Field>
              <Field label="Donation type" required>
                <select className={inputClass} name="donationType" onChange={(event) => setSelectedDonationType(event.target.value)} required value={selectedDonationType}>{references.filter((ref) => ref.listKey === 'donation_types').map((ref) => <option key={ref.valueKey} value={ref.valueKey}>{ref.label}</option>)}</select>
              </Field>
              <Field label="Received date and time">
                <input className={inputClass} name="receivedAt" type="datetime-local" />
              </Field>
              <Field label="Amount (PHP)" required={!['in_kind_goods', 'in_kind_equipment'].includes(selectedDonationType)}>
                <input className={inputClass} min="0.01" name="amountPhp" required={!['in_kind_goods', 'in_kind_equipment'].includes(selectedDonationType)} step="0.01" type="number" />
              </Field>
              <Field label="Reference number">
                <input className={inputClass} maxLength={120} name="referenceNumber" />
              </Field>
              <div className="sm:col-span-2">
                <Field label="Description" required><textarea className={`${inputClass} min-h-20 py-2`} maxLength={1000} minLength={2} name="description" required /></Field>
              </div>
              {['in_kind_goods', 'in_kind_equipment'].includes(selectedDonationType) && <div className="sm:col-span-2 grid gap-3 rounded-md bg-rose-50 p-4 sm:grid-cols-2">
                <Field label="In-kind item description" required><input className={inputClass} maxLength={200} minLength={2} name="itemDescription" required /></Field>
                <Field label="Quantity" required><input className={inputClass} min="0.001" name="quantity" required step="0.001" type="number" /></Field>
                <Field label="Unit" required><input className={inputClass} maxLength={40} minLength={1} name="unitLabel" placeholder="box, kg, piece" required /></Field>
                <Field label="Estimated value (PHP)"><input className={inputClass} min="0" name="estimatedValuePhp" step="0.01" type="number" /></Field>
                <p className="text-xs text-stone-600 sm:col-span-2">Complete item details for in-kind goods or equipment. The server requires at least one item for those donation types.</p>
              </div>}
              {selectedDonationType === 'gift_check' && <div className="sm:col-span-2 grid gap-3 rounded-md border border-amber-100 p-4 sm:grid-cols-2">
                <Field label="Gift-check number"><input className={inputClass} maxLength={80} name="checkNumber" /></Field>
                <Field label="Issuing bank"><input className={inputClass} maxLength={120} name="issuingBank" /></Field>
                <Field label="Expiry date"><input className={inputClass} name="expiresOn" type="date" /></Field>
                <Field label="Gift-check notes"><input className={inputClass} maxLength={500} name="giftCheckNotes" /></Field>
                <p className="text-xs text-stone-600 sm:col-span-2">Gift-check fields are only saved when Gift check is selected.</p>
              </div>}
              <FormActions saving={saving} onCancel={() => setDialog(null)} label="Record donation" />
            </form>
          )}
          {dialog === 'donor' && (
            <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={(event) => void handleCreateDonor(event)}>
              <Field label="Name" required><input className={inputClass} maxLength={160} minLength={2} name="displayName" required /></Field>
              <Field label="Donor type" required><select className={inputClass} name="donorType"><option value="individual">Individual</option><option value="organization">Organization</option><option value="anonymous">Anonymous</option></select></Field>
              <Field label="Email"><input className={inputClass} maxLength={254} name="email" type="email" /></Field>
              <Field label="Phone"><input className={inputClass} maxLength={32} name="phone" /></Field>
              <Field label="Address"><input className={inputClass} maxLength={300} name="address" /></Field>
              <Field label="Notes"><input className={inputClass} maxLength={1000} name="notes" /></Field>
              <FormActions saving={saving} onCancel={() => setDialog(null)} label="Save donor" />
            </form>
          )}
          {dialog === 'income' && (
            <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={(event) => void handleCreateIncome(event)}>
              <Field label="Income category" required><select className={inputClass} name="categoryKey" required>{references.filter((ref) => ref.listKey === 'income_categories').map((ref) => <option key={ref.valueKey} value={ref.valueKey}>{ref.label}</option>)}</select></Field>
              <Field label="Date received" required><input className={inputClass} name="receivedOn" required type="date" /></Field>
              <Field label="Amount (PHP)" required><input className={inputClass} min="0.01" name="amountPhp" required step="0.01" type="number" /></Field>
              <Field label="Source"><input className={inputClass} maxLength={160} name="sourceName" /></Field>
              <div className="sm:col-span-2"><Field label="Description" required><textarea className={`${inputClass} min-h-20 py-2`} maxLength={1000} minLength={2} name="description" required /></Field></div>
              <FormActions saving={saving} onCancel={() => setDialog(null)} label="Save income" />
            </form>
          )}
        </Dialog>
      )}

      {pendingAction && (
        <Dialog
          title={pendingAction.kind === 'donor' ? `${pendingAction.donor.status === 'active' ? 'Deactivate' : 'Reactivate'} donor?` : `Void ${pendingAction.label}?`}
          close={() => setPendingAction(null)}
        >
          <form className="grid gap-4 p-5" onSubmit={(event) => void handleConfirmAction(event)}>
            <p className="text-sm leading-6 text-stone-600">
              {pendingAction.kind === 'donor'
                ? 'This changes the donor status only. Existing donation history remains unchanged.'
                : 'Voiding is permanent for this financial record. The original record and reason are retained.'}
            </p>
            {pendingAction.kind !== 'donor' && <Field label="Reason for voiding" required><textarea className={`${inputClass} min-h-20 py-2`} maxLength={500} minLength={2} name="reason" required /></Field>}
            <FormActions saving={saving} onCancel={() => setPendingAction(null)} label="Confirm status change" destructive={pendingAction.kind !== 'donor'} />
          </form>
        </Dialog>
      )}
    </>
  )
}

function StatusBadge({ status }: { status: string }) {
  const active = ['received', 'available', 'active'].includes(status)
  return <span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${active ? 'bg-emerald-50 text-emerald-800' : status === 'redeemed' ? 'bg-blue-50 text-blue-800' : 'bg-stone-100 text-stone-600'}`}>{status.replaceAll('_', ' ')}</span>
}

function RecordsTable({
  title,
  columns,
  empty,
  search,
  setSearch,
  children,
}: {
  title: string
  columns: string[]
  empty: string
  search: string
  setSearch: (value: string) => void
  children: ReactNode
}) {
  return (
    <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f1dddd] bg-[#fff9f9] px-4 py-3">
        <div><h2 className="font-semibold text-wine-950">{title}</h2><p className="mt-1 text-xs text-stone-500">Records are retained; status changes do not delete data.</p></div>
        <label className="relative w-full sm:max-w-xs"><Search aria-hidden="true" className="absolute left-3 top-2.5 text-stone-400" size={16} /><input className="min-h-9 w-full rounded-md border border-stone-300 pl-9 pr-3 text-sm" onChange={(event) => setSearch(event.target.value)} placeholder="Search records" value={search} /></label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-white text-xs uppercase tracking-wide text-stone-500"><tr>{columns.map((column) => <th className="px-4 py-3 font-semibold" key={column}>{column}</th>)}</tr></thead>
          <tbody>{children}</tbody>
        </table>
      </div>
      {!Children.count(children) && <p className="px-4 py-10 text-center text-sm text-stone-500">{empty}</p>}
    </section>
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
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) close() }}>
      <section aria-labelledby="donation-dialog-title" aria-modal="true" className="my-auto max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white shadow-xl" role="dialog">
        <header className="sticky top-0 z-10 flex items-center justify-between border-b border-rose-100 bg-white px-5 py-4">
          <h2 className="font-bold text-ink" id="donation-dialog-title">{title}</h2>
          <button aria-label="Close dialog" className="rounded p-1 text-stone-500 hover:bg-rose-50" onClick={close} type="button"><X size={18} /></button>
        </header>
        {children}
      </section>
    </div>
  )
}

function FormActions({
  saving,
  onCancel,
  label,
  destructive = false,
}: {
  saving: boolean
  onCancel: () => void
  label: string
  destructive?: boolean
}) {
  return (
    <div className="flex flex-col-reverse gap-2 border-t border-rose-100 pt-4 sm:col-span-2 sm:flex-row sm:justify-end">
      <button className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold text-stone-700" onClick={onCancel} type="button">Cancel</button>
      <button className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold text-white disabled:opacity-60 ${destructive ? 'bg-red-800' : 'bg-wine-900'}`} disabled={saving} type="submit">{saving && <LoaderCircle className="animate-spin" size={15} />}{label}</button>
    </div>
  )
}
