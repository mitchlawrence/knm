import {
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  LoaderCircle,
  Pencil,
  Plus,
  Printer,
  Search,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { getStaffPermissions, restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../../mis/components/mis-layout'
import MisPageLoading from '../../mis/components/mis-page-loading'
import {
  addCaseRelative,
  getCaseRecord,
  listCaseAssignees,
  listCaseRecords,
  updateCaseRecord,
  updateCaseRelativeContact,
  type CaseAssignee,
  type CaseChangeEntry,
  type CaseHistoryEntry,
  type CaseRecordDetail,
  type CaseRecordSummary,
  type CaseRelative,
} from '../resident-workflow-api'

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'
type CaseFilter = 'all' | 'open' | 'resolved'

const caseTypes = [
  ['abandoned', 'Abandoned'],
  ['neglected', 'Neglected'],
  ['homeless', 'Homeless'],
  ['found_wandering', 'Found wandering'],
  ['indigent', 'Indigent'],
  ['family_referred', 'Family referred'],
  ['other', 'Other'],
] as const

const caseStatuses: Array<{ value: CaseRecordSummary['status']; label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'closed', label: 'Closed' },
]

function displayDate(value: string | null) {
  if (!value) return 'Not recorded'
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function displayAge(birthDate: string | null, estimatedAge: number | null) {
  if (!birthDate) return estimatedAge === null ? 'Age not recorded' : `~${estimatedAge} years`

  const date = new Date(`${birthDate}T00:00:00`)
  if (Number.isNaN(date.getTime())) return 'Age not recorded'

  const today = new Date()
  let age = today.getFullYear() - date.getFullYear()
  if (
    today.getMonth() < date.getMonth() ||
    (today.getMonth() === date.getMonth() && today.getDate() < date.getDate())
  ) {
    age -= 1
  }
  return age >= 0 ? `${age} years old` : 'Age not recorded'
}

function caseTypeLabel(value: string | null, otherDetail?: string | null) {
  if (!value) return 'Not classified'
  const label = caseTypes.find(([key]) => key === value)?.[1] ?? value
  return value === 'other' && otherDetail ? `${label}: ${otherDetail}` : label
}

function statusClass(status: CaseRecordSummary['status']) {
  if (status === 'completed') return 'bg-emerald-50 text-emerald-800'
  if (status === 'closed') return 'bg-stone-100 text-stone-700'
  return 'bg-amber-50 text-amber-900'
}

export default function CaseRecordsPage() {
  const caseId = window.location.pathname.split('/').filter(Boolean)[2]
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [records, setRecords] = useState<CaseRecordSummary[]>([])
  const [assignees, setAssignees] = useState<CaseAssignee[]>([])
  const [detail, setDetail] = useState<CaseRecordDetail | null>(null)
  const [relatives, setRelatives] = useState<CaseRelative[]>([])
  const [history, setHistory] = useState<CaseHistoryEntry[]>([])
  const [changes, setChanges] = useState<CaseChangeEntry[]>([])
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<CaseFilter>('all')
  const [workerFilter, setWorkerFilter] = useState('all')
  const [caseTypeFilter, setCaseTypeFilter] = useState('all')
  const [editingCase, setEditingCase] = useState(false)
  const [editCaseType, setEditCaseType] = useState<NonNullable<CaseRecordSummary['caseType']>>('abandoned')
  const [addingRelative, setAddingRelative] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [detailRevision, setDetailRevision] = useState(0)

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
        if (!permissions.includes('residents.manage')) {
          setPageState('forbidden')
          return
        }

        const [caseList, workerList, caseDetail] = await Promise.all([
          listCaseRecords(),
          listCaseAssignees(),
          caseId ? getCaseRecord(caseId) : Promise.resolve(null),
        ])
        if (active) {
          setSession(restoredSession)
          setRecords(caseList)
          setAssignees(workerList)
          if (caseDetail) {
            setDetail(caseDetail.caseRecord)
            setRelatives(caseDetail.relatives)
            setHistory(caseDetail.history)
            setChanges(caseDetail.changes)
          }
          setPageState('ready')
        }
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Case records could not be loaded.')
          setPageState('error')
        }
      }
    }

    void initialize()
    return () => {
      active = false
    }
  }, [caseId])

  async function reloadDetail() {
    if (!caseId) return
    const result = await getCaseRecord(caseId)
    setDetail(result.caseRecord)
    setRelatives(result.relatives)
    setHistory(result.history)
    setChanges(result.changes)
    setRecords(await listCaseRecords())
    setDetailRevision((revision) => revision + 1)
  }

  async function handleSignOut() {
    try {
      await signOut()
      window.location.replace('/mis/login')
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : 'We could not end your session.')
    }
  }

  const filteredRecords = useMemo(() => {
    const searchTerm = query.trim().toLocaleLowerCase()
    return records.filter((record) => {
      const matchesQuery =
        !searchTerm ||
        record.caseNumber.toLocaleLowerCase().includes(searchTerm) ||
        record.residentName.toLocaleLowerCase().includes(searchTerm) ||
        (record.residentNumber ?? '').toLocaleLowerCase().includes(searchTerm)
      return (
        matchesQuery &&
        (statusFilter === 'all' ||
          (statusFilter === 'open' && ['open', 'in_progress'].includes(record.status)) ||
          (statusFilter === 'resolved' && ['completed', 'closed'].includes(record.status))) &&
        (caseTypeFilter === 'all' || record.caseType === caseTypeFilter) &&
        (workerFilter === 'all' || record.assignedTo === workerFilter)
      )
    })
  }, [records, query, statusFilter, caseTypeFilter, workerFilter])

  async function handleSaveCase(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!caseId) return
    setError('')
    setNotice('')
    setSaving(true)
    const formData = new FormData(event.currentTarget)

    try {
      await updateCaseRecord(caseId, {
        status: String(formData.get('status')) as CaseRecordSummary['status'],
        assignedTo: String(formData.get('assignedTo')),
        caseType: String(formData.get('caseType')) as NonNullable<CaseRecordSummary['caseType']>,
        otherCaseTypeDetail:
          String(formData.get('caseType')) === 'other'
            ? String(formData.get('otherCaseTypeDetail') ?? '').trim() || null
            : null,
        familyTracingDate: String(formData.get('familyTracingDate') ?? '') || null,
        livingSituation: String(formData.get('livingSituation') ?? '').trim() || null,
        placeFound: String(formData.get('placeFound') ?? '').trim() || null,
        circumstances: String(formData.get('circumstances') ?? '').trim() || null,
        findings: String(formData.get('findings') ?? '').trim() || null,
      })
      await reloadDetail()
      setEditingCase(false)
      setNotice('Case record saved.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The case record could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  async function handleCompleteCase() {
    if (!caseId || !detail || !window.confirm('Mark this case as completed?')) return
    setError('')
    setNotice('')
    setSaving(true)
    try {
      await updateCaseRecord(caseId, { status: 'completed' })
      await reloadDetail()
      setNotice('Case marked as completed.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The case could not be completed.')
    } finally {
      setSaving(false)
    }
  }

  async function handleAddRelative(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!caseId) return
    setError('')
    setSaving(true)
    const form = event.currentTarget
    const formData = new FormData(form)
    try {
      await addCaseRelative(caseId, {
        fullName: String(formData.get('fullName') ?? '').trim(),
        relationship: String(formData.get('relationship') ?? '').trim(),
        contactNumber: String(formData.get('contactNumber') ?? '').trim() || null,
        address: String(formData.get('address') ?? '').trim() || null,
        contactStatus: String(formData.get('contactStatus') ?? 'not_contacted') as CaseRelative['contactStatus'],
        lastContactDate: String(formData.get('lastContactDate') ?? '') || null,
        notes: String(formData.get('notes') ?? '').trim() || null,
      })
      form.reset()
      setAddingRelative(false)
      await reloadDetail()
      setNotice('Relative added to the case file.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The relative could not be added.')
    } finally {
      setSaving(false)
    }
  }

  async function handleRelativeStatus(event: FormEvent<HTMLFormElement>, relative: CaseRelative) {
    event.preventDefault()
    if (!caseId) return
    setError('')
    setSaving(true)
    const formData = new FormData(event.currentTarget)
    try {
      await updateCaseRelativeContact(caseId, relative.id, {
        contactStatus: String(formData.get('contactStatus')) as CaseRelative['contactStatus'],
        lastContactDate: String(formData.get('lastContactDate') ?? '') || null,
      })
      await reloadDetail()
      setNotice('Relative contact status saved.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The relative contact status could not be saved.')
    } finally {
      setSaving(false)
    }
  }

  if (pageState === 'loading') {
    return <MisPageLoading activeItem="case-records" breadcrumbs={['Business Operations', 'Resident Management', 'Case Records']} label="Loading case records" onSignOut={() => void handleSignOut()} session={session} />
  }

  if (pageState !== 'ready' || !session) {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4">
        <section className="max-w-md rounded-xl border border-rose-200 bg-white p-7">
          <h1 className="text-xl font-bold text-wine-950">
            {pageState === 'forbidden' ? 'Case records access restricted' : 'Case records unavailable'}
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            {pageState === 'forbidden' ? 'Your assigned permissions do not include case management.' : error}
          </p>
          <a className="mt-5 inline-flex items-center gap-2 font-semibold text-wine-900" href="/mis/residents">Return to resident overview</a>
        </section>
      </main>
    )
  }

  const countsByType = caseTypes.map(([key, label]) => ({
    key,
    label,
    count: records.filter((record) => record.caseType === key).length,
    openCount: records.filter(
      (record) => record.caseType === key && ['open', 'in_progress'].includes(record.status),
    ).length,
  }))

  const activeCaseCount = records.filter((record) =>
    ['open', 'in_progress'].includes(record.status),
  ).length

  return (
    <MisLayout
      activeItem="case-records"
      breadcrumbs={['Business Operations', 'Resident Management', 'Case Records', ...(detail ? [detail.caseNumber] : [])]}
      onSignOut={() => void handleSignOut()}
      session={session}
    >
      <section className="space-y-5">
        {error && <p aria-live="polite" className="rounded-md bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</p>}
        {notice && <p aria-live="polite" className="rounded-md bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">{notice}</p>}

        {!detail ? (
          <>
            <header>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">Resident management</p>
              <h1 className="mt-1 text-2xl font-bold text-ink">Case Records</h1>
              <p className="mt-1 text-sm text-stone-600">Manage investigations, family tracing, assigned case workers, and case history.</p>
            </header>

            <div className="grid overflow-hidden rounded-lg border border-[#f1dddd] bg-white sm:grid-cols-2 xl:grid-cols-7">
              <button
                aria-pressed={caseTypeFilter === 'all'}
                className={`border-b border-[#f1dddd] p-3 text-left xl:border-b-0 xl:border-r ${
                  caseTypeFilter === 'all' ? 'bg-[#fff8fb]' : 'hover:bg-[#fffafa]'
                }`}
                onClick={() => setCaseTypeFilter('all')}
                type="button"
              >
                <p className="text-2xl font-bold text-ink">{records.length}</p>
                <p className="text-xs text-stone-600">All case types</p>
                <p className="mt-1 text-[11px] text-stone-500">{activeCaseCount} open</p>
              </button>
              {countsByType.map((item) => (
                <button
                  aria-pressed={caseTypeFilter === item.key}
                  className={`border-b border-[#f1dddd] p-3 text-left last:border-r-0 xl:border-b-0 xl:border-r ${
                    caseTypeFilter === item.key ? 'bg-[#fff8fb]' : 'hover:bg-[#fffafa]'
                  }`}
                  key={item.key}
                  onClick={() =>
                    setCaseTypeFilter((current) => (current === item.key ? 'all' : item.key))
                  }
                  type="button"
                >
                  <p className="text-2xl font-bold text-ink">{item.count}</p>
                  <p className="text-xs text-stone-600">{item.label}</p>
                  <p className="mt-1 text-[11px] text-stone-500">{item.openCount} open</p>
                </button>
              ))}
            </div>

            <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
              <div className="flex flex-wrap items-center gap-2 border-b border-[#f1dddd] p-3">
                <label className="relative block w-full sm:max-w-sm">
                  <span className="sr-only">Search case records</span>
                  <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" size={16} />
                  <input aria-label="Search case records" className="min-h-10 w-full rounded-md border border-[#e6d1d1] pl-9 pr-3 text-sm" onChange={(event) => setQuery(event.target.value)} placeholder="Search case code or resident" value={query} />
                </label>
                <div aria-label="Filter by case status" className="flex flex-wrap gap-1" role="group">
                  {([
                    ['open', 'Open and in progress'],
                    ['resolved', 'Completed or closed'],
                    ['all', 'All'],
                  ] as const).map(([value, label]) => (
                    <button
                      aria-pressed={statusFilter === value}
                      className={`min-h-9 rounded-full border px-3 text-xs font-semibold ${
                        statusFilter === value
                          ? 'border-[#78002f] bg-[#78002f] text-white'
                          : 'border-[#dfcccc] text-stone-700 hover:bg-stone-50'
                      }`}
                      key={value}
                      onClick={() => setStatusFilter(value)}
                      type="button"
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <select aria-label="Filter by social worker" className="min-h-10 rounded-md border border-[#e6d1d1] bg-white px-3 text-sm" onChange={(event) => setWorkerFilter(event.target.value)} value={workerFilter}>
                  <option value="all">All social workers</option>
                  {assignees.map((worker) => <option key={worker.id} value={worker.id}>{worker.fullName}</option>)}
                </select>
              </div>
              {filteredRecords.length === 0 ? (
                <div className="px-5 py-14 text-center">
                  <ClipboardList aria-hidden="true" className="mx-auto text-wine-800" size={28} />
                  <p className="mt-3 font-semibold text-ink">{records.length === 0 ? 'No case records yet' : 'No cases match these filters'}</p>
                  <p className="mt-2 text-sm text-stone-600">{records.length === 0 ? 'Case files are created with admission applications.' : 'Change your search or filters to see other cases.'}</p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[1120px] text-left text-sm">
                    <thead className="bg-[#fff9f9] text-xs text-stone-600">
                      <tr><th className="px-3 py-3 font-semibold">Case code</th><th className="px-3 py-3 font-semibold">Resident</th><th className="px-3 py-3 font-semibold">Case type</th><th className="px-3 py-3 font-semibold">Status</th><th className="px-3 py-3 font-semibold">Social worker</th><th className="px-3 py-3 font-semibold">Assigned</th><th className="px-3 py-3 font-semibold">Family tracing</th><th className="px-3 py-3 font-semibold">Relatives</th><th className="px-3 py-3 text-right font-semibold">Days open</th></tr>
                    </thead>
                    <tbody className="divide-y divide-[#f2e3e3]">
                      {filteredRecords.map((record) => (
                        <tr className="align-top hover:bg-[#fffafa]" key={record.id}>
                          <td className="px-3 py-3"><a className="font-semibold text-wine-900 hover:underline" href={`/mis/cases/${encodeURIComponent(record.id)}`}>{record.caseNumber}</a></td>
                          <td className="px-3 py-3"><a className="font-medium text-ink hover:text-wine-900" href={`/mis/cases/${encodeURIComponent(record.id)}`}>{record.residentName}</a>{record.admissionStatus === 'in_progress' && <span className="ml-2 rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-900">Applicant</span>}<p className="mt-1 text-xs text-stone-500">{record.residentNumber ?? record.admissionNumber}</p></td>
                          <td className="px-3 py-3 text-stone-700">{caseTypeLabel(record.caseType, record.otherCaseTypeDetail)}</td>
                          <td className="px-3 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${statusClass(record.status)}`}>{caseStatuses.find((status) => status.value === record.status)?.label}</span></td>
                          <td className="px-3 py-3 text-stone-700">{record.assignedWorker}</td>
                          <td className="px-3 py-3 text-stone-700">{displayDate(record.assignedAt)}</td>
                          <td className="px-3 py-3 text-stone-700">{record.familyTracingDate ? displayDate(record.familyTracingDate) : 'Not yet conducted'}</td>
                          <td className="px-3 py-3 text-stone-700">{record.relativeCount}</td>
                          <td className="px-3 py-3 text-right font-medium text-stone-700">{record.daysOpen}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        ) : (
          <>
            <div className="case-record-print space-y-5">
              <header className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <a className="case-record-actions inline-flex items-center gap-2 text-sm font-semibold text-wine-900" href="/mis/cases">
                    <ArrowLeft size={16} />Back
                  </a>
                  <p className="mt-3 text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">Case record</p>
                  <div className="mt-1 flex flex-wrap items-center gap-3">
                    <h1 className="text-2xl font-bold text-ink">{detail.caseNumber}</h1>
                    <span className="rounded-md border border-[#dfcccc] bg-white px-2 py-1 text-xs font-semibold text-wine-900">
                      {caseTypeLabel(detail.caseType, detail.otherCaseTypeDetail)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-stone-600">
                    Social investigation for {detail.residentName || detail.applicantName} ·{' '}
                    {caseStatuses.find((status) => status.value === detail.status)?.label}
                  </p>
                </div>
                <div className="case-record-actions flex flex-wrap gap-2">
                  <button
                    className="inline-flex min-h-10 items-center gap-2 rounded-md border border-[#dfcccc] bg-white px-3 text-sm font-semibold text-stone-800 disabled:opacity-50"
                    disabled={saving || detail.status === 'completed' || detail.status === 'closed'}
                    onClick={() => void handleCompleteCase()}
                    type="button"
                  >
                    <CheckCircle2 size={16} />Complete case
                  </button>
                  <button
                    className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-3 text-sm font-semibold text-white"
                    onClick={() => {
                      setEditCaseType(detail.caseType ?? 'abandoned')
                      setEditingCase(true)
                    }}
                    type="button"
                  >
                    <Pencil size={15} />Edit case
                  </button>
                  <button
                    className="inline-flex min-h-10 items-center gap-2 rounded-md border border-[#dfcccc] bg-white px-3 text-sm font-semibold text-stone-800"
                    onClick={() => window.print()}
                    type="button"
                  >
                    <Printer size={16} />Print
                  </button>
                </div>
              </header>

              <div className="grid gap-4 xl:grid-cols-2">
                <section className="rounded-lg border border-[#f1dddd] bg-white p-4">
                  <h2 className="font-bold text-ink">Resident</h2>
                  <div className="mt-3 flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-wine-900">{detail.residentName || detail.applicantName}</p>
                      <p className="mt-1 text-xs text-stone-500">
                        {detail.residentNumber ?? detail.admissionNumber ?? 'No record number'}
                      </p>
                    </div>
                    <span className="rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                      {detail.residentStatus ?? (detail.admissionStatus === 'in_progress' ? 'Applicant' : 'Not recorded')}
                    </span>
                  </div>
                  <dl className="mt-3 divide-y divide-[#f2e3e3] text-sm">
                    <div className="grid grid-cols-[minmax(7rem,0.7fr)_1fr] gap-3 py-2">
                      <dt className="text-stone-500">Age / sex</dt>
                      <dd className="font-medium text-ink">{displayAge(detail.birthDate, detail.estimatedAge)} · {detail.sex}</dd>
                    </div>
                    <div className="grid grid-cols-[minmax(7rem,0.7fr)_1fr] gap-3 py-2">
                      <dt className="text-stone-500">Origin</dt>
                      <dd className="font-medium text-ink">{detail.homeAddress ?? 'Not recorded'}</dd>
                    </div>
                    <div className="grid grid-cols-[minmax(7rem,0.7fr)_1fr] gap-3 py-2">
                      <dt className="text-stone-500">Room</dt>
                      <dd className="font-medium text-ink">{detail.roomCode ?? 'Not assigned'}</dd>
                    </div>
                    <div className="grid grid-cols-[minmax(7rem,0.7fr)_1fr] gap-3 py-2">
                      <dt className="text-stone-500">Admission</dt>
                      <dd className="font-medium text-ink">
                        {detail.admissionNumber ?? 'No admission number'} · {displayDate(detail.admissionDate)}
                      </dd>
                    </div>
                  </dl>
                  {detail.residentId && (
                    <a className="case-record-actions mt-3 inline-flex font-semibold text-wine-900 hover:underline" href={`/mis/residents/${encodeURIComponent(detail.residentId)}`}>
                      Open resident profile
                    </a>
                  )}
                </section>

                <section className="rounded-lg border border-[#f1dddd] bg-white p-4">
                  <h2 className="font-bold text-ink">Case work</h2>
                  <dl className="mt-3 divide-y divide-[#f2e3e3] text-sm">
                    <div className="grid grid-cols-[minmax(8rem,0.7fr)_1fr] gap-3 py-2">
                      <dt className="text-stone-500">Case type</dt>
                      <dd className="font-medium text-ink">{caseTypeLabel(detail.caseType, detail.otherCaseTypeDetail)}</dd>
                    </div>
                    <div className="grid grid-cols-[minmax(8rem,0.7fr)_1fr] gap-3 py-2">
                      <dt className="text-stone-500">Status</dt>
                      <dd><span className={`rounded-full px-2 py-1 text-xs font-semibold ${statusClass(detail.status)}`}>{caseStatuses.find((status) => status.value === detail.status)?.label}</span></dd>
                    </div>
                    <div className="grid grid-cols-[minmax(8rem,0.7fr)_1fr] gap-3 py-2">
                      <dt className="text-stone-500">Social worker</dt>
                      <dd className="font-medium text-ink">{detail.assignedWorker}</dd>
                    </div>
                    <div className="grid grid-cols-[minmax(8rem,0.7fr)_1fr] gap-3 py-2">
                      <dt className="text-stone-500">Date assigned</dt>
                      <dd className="font-medium text-ink">{displayDate(detail.assignedAt)}</dd>
                    </div>
                    <div className="grid grid-cols-[minmax(8rem,0.7fr)_1fr] gap-3 py-2">
                      <dt className="text-stone-500">Family tracing conducted</dt>
                      <dd className="font-medium text-ink">{detail.familyTracingDate ? displayDate(detail.familyTracingDate) : 'Not yet conducted'}</dd>
                    </div>
                    <div className="grid grid-cols-[minmax(8rem,0.7fr)_1fr] gap-3 py-2">
                      <dt className="text-stone-500">Date completed</dt>
                      <dd className="font-medium text-ink">{detail.completedAt ? displayDate(detail.completedAt) : 'Not yet completed'}</dd>
                    </div>
                  </dl>
                </section>
              </div>

              <section className="rounded-lg border border-[#f1dddd] bg-white p-4">
                <h2 className="font-bold text-ink">Background</h2>
                <dl className="mt-3 divide-y divide-[#f2e3e3] text-sm">
                  <div className="grid gap-1 py-2 sm:grid-cols-[minmax(13rem,0.5fr)_1fr]">
                    <dt className="text-stone-500">Living situation before admission</dt>
                    <dd className="font-medium text-ink">{detail.livingSituation ?? 'Not recorded'}</dd>
                  </div>
                  <div className="grid gap-1 py-2 sm:grid-cols-[minmax(13rem,0.5fr)_1fr]">
                    <dt className="text-stone-500">Place found</dt>
                    <dd className="font-medium text-ink">{detail.placeFound ?? 'Not recorded'}</dd>
                  </div>
                  <div className="grid gap-1 py-2 sm:grid-cols-[minmax(13rem,0.5fr)_1fr]">
                    <dt className="text-stone-500">Circumstances</dt>
                    <dd className="font-medium text-ink">{detail.circumstances ?? detail.reason ?? 'Not recorded'}</dd>
                  </div>
                  <div className="grid gap-1 py-2 sm:grid-cols-[minmax(13rem,0.5fr)_1fr]">
                    <dt className="text-stone-500">Referred by</dt>
                    <dd className="font-medium text-ink">
                      {detail.referralSource === 'not_recorded' ? 'Not recorded' : detail.referralSource}
                      {detail.referralSourceOtherDetail ? `: ${detail.referralSourceOtherDetail}` : ''}
                      {detail.referredBy ? ` · ${detail.referredBy}` : ''}
                      {' · '}{displayDate(detail.referralDate)}
                    </dd>
                  </div>
                </dl>
              </section>

              <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#f1dddd] px-4 py-3">
                  <div>
                    <h2 className="font-bold text-ink">Known family and relatives</h2>
                    <p className="mt-1 text-xs text-stone-500">{relatives.length} contact(s) on this case</p>
                  </div>
                  <button
                    className="case-record-actions inline-flex min-h-9 items-center gap-2 rounded-md border border-[#dfcccc] px-3 text-sm font-semibold text-wine-900"
                    onClick={() => setAddingRelative((current) => !current)}
                    type="button"
                  >
                    {addingRelative ? <X size={15} /> : <Plus size={15} />}
                    {addingRelative ? 'Cancel' : 'Add relative'}
                  </button>
                </div>
                {addingRelative && (
                  <form className="case-record-actions grid gap-3 border-b border-[#f1dddd] p-4 sm:grid-cols-2" onSubmit={(event) => void handleAddRelative(event)}>
                    <label className="grid gap-1 text-xs font-semibold text-stone-700">Full name<input className="min-h-9 rounded-md border border-stone-300 px-2 text-sm font-normal" maxLength={160} minLength={2} name="fullName" required /></label>
                    <label className="grid gap-1 text-xs font-semibold text-stone-700">Relationship<input className="min-h-9 rounded-md border border-stone-300 px-2 text-sm font-normal" maxLength={120} minLength={2} name="relationship" required /></label>
                    <label className="grid gap-1 text-xs font-semibold text-stone-700">Address<input className="min-h-9 rounded-md border border-stone-300 px-2 text-sm font-normal" maxLength={2000} name="address" /></label>
                    <label className="grid gap-1 text-xs font-semibold text-stone-700">Contact number<input className="min-h-9 rounded-md border border-stone-300 px-2 text-sm font-normal" maxLength={40} name="contactNumber" /></label>
                    <label className="grid gap-1 text-xs font-semibold text-stone-700">Contact status<select className="min-h-9 rounded-md border border-stone-300 bg-white px-2 text-sm font-normal" name="contactStatus"><option value="not_contacted">Not contacted</option><option value="contacted">Contacted</option><option value="unreachable">Unreachable</option><option value="declined">Declined</option></select></label>
                    <label className="grid gap-1 text-xs font-semibold text-stone-700">Last contact date<input className="min-h-9 rounded-md border border-stone-300 px-2 text-sm font-normal" name="lastContactDate" type="date" /></label>
                    <label className="grid gap-1 text-xs font-semibold text-stone-700 sm:col-span-2">Notes<textarea className="min-h-16 rounded-md border border-stone-300 px-2 py-1 text-sm font-normal" maxLength={2000} name="notes" /></label>
                    <div className="flex justify-end sm:col-span-2"><button className="min-h-9 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={saving} type="submit">Save relative</button></div>
                  </form>
                )}
                {relatives.length === 0 ? (
                  <p className="px-4 py-8 text-center text-sm text-stone-600">No relatives identified. Family tracing has not found relatives yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[850px] text-left text-sm">
                      <thead className="bg-[#fff9f9] text-xs text-stone-600">
                        <tr><th className="px-3 py-2 font-semibold">Name</th><th className="px-3 py-2 font-semibold">Relationship</th><th className="px-3 py-2 font-semibold">Address</th><th className="px-3 py-2 font-semibold">Contact number</th><th className="px-3 py-2 font-semibold">Last contact</th><th className="px-3 py-2 font-semibold">Contact status</th><th className="case-record-actions px-3 py-2 font-semibold">Update</th></tr>
                      </thead>
                      <tbody className="divide-y divide-[#f2e3e3]">
                        {relatives.map((relative) => (
                          <tr key={relative.id}>
                            <td className="px-3 py-2 font-medium text-ink">{relative.fullName}</td>
                            <td className="px-3 py-2">{relative.relationship}</td>
                            <td className="px-3 py-2">{relative.address ?? 'Not recorded'}</td>
                            <td className="px-3 py-2">{relative.contactNumber ?? 'Not recorded'}</td>
                            <td className="px-3 py-2">{relative.lastContactAt ? displayDate(relative.lastContactAt) : 'Not yet contacted'}</td>
                            <td className="px-3 py-2 capitalize">{relative.contactStatus.replaceAll('_', ' ')}</td>
                            <td className="case-record-actions px-3 py-2">
                              <form className="flex items-center gap-2" onSubmit={(event) => void handleRelativeStatus(event, relative)}>
                                <select aria-label={`Contact status for ${relative.fullName}`} className="min-h-8 rounded border border-stone-300 bg-white px-2 text-xs" defaultValue={relative.contactStatus} name="contactStatus">
                                  <option value="not_contacted">Not contacted</option><option value="contacted">Contacted</option><option value="unreachable">Unreachable</option><option value="declined">Declined</option>
                                </select>
                                <input aria-label={`Last contact date for ${relative.fullName}`} className="min-h-8 w-32 rounded border border-stone-300 px-2 text-xs" defaultValue={relative.lastContactAt?.slice(0, 10) ?? ''} name="lastContactDate" type="date" />
                                <button className="min-h-8 rounded bg-[#78002f] px-2 text-xs font-semibold text-white" disabled={saving} type="submit">Save</button>
                              </form>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(17rem,0.45fr)]">
                <section className="rounded-lg border border-[#f1dddd] bg-white p-4">
                  <h2 className="font-bold text-ink">Social worker&apos;s findings</h2>
                  <p className="mt-3 whitespace-pre-wrap text-sm text-stone-700">
                    {detail.findings ?? 'No findings recorded yet.'}
                  </p>
                </section>
                <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
                  <h2 className="border-b border-[#f1dddd] px-4 py-3 font-bold text-ink">Change history</h2>
                  {changes.length === 0 ? (
                    <p className="px-4 py-4 text-sm text-stone-600">No changes since the case was opened.</p>
                  ) : (
                    <ol className="divide-y divide-[#f2e3e3]">
                      {changes.map((change) => (
                        <li className="px-4 py-3" key={change.id}>
                          <p className="text-sm font-semibold text-ink">{change.summary}</p>
                          <p className="mt-1 text-xs text-stone-600">
                            {change.changedBy} · {displayDate(change.changedAt)}
                          </p>
                          <p className="mt-1 text-xs text-stone-500">{change.changedFields.join(', ')}</p>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              </div>

              {history.length > 0 && (
                <details className="rounded-lg border border-[#f1dddd] bg-white p-4">
                  <summary className="cursor-pointer font-bold text-ink">Recorded case activities ({history.length})</summary>
                  <ol className="mt-4 space-y-4">
                    {history.map((entry) => (
                      <li className="border-l-2 border-[#d6a8b7] pl-3" key={entry.id}>
                        <p className="text-xs font-semibold uppercase tracking-wide text-[#9b1850]">{entry.category.replaceAll('_', ' ')} · {displayDate(entry.recordedAt)}</p>
                        <p className="mt-1 whitespace-pre-wrap text-sm text-ink">{entry.details}</p>
                        {entry.outcome && <p className="mt-1 text-xs text-stone-600">Outcome: {entry.outcome}</p>}
                        {entry.recordedBy && <p className="mt-1 text-[11px] text-stone-500">Recorded by {entry.recordedBy}</p>}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </div>

            {editingCase && (
              <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
                <section aria-labelledby="edit-case-title" aria-modal="true" className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-stone-200 bg-white shadow-xl" role="dialog">
                  <header className="flex items-center justify-between border-b border-stone-200 px-5 py-4">
                    <h2 className="text-lg font-bold text-ink" id="edit-case-title">Edit {detail.caseNumber}</h2>
                    <button aria-label="Close edit case form" className="rounded p-1 text-stone-500 hover:bg-stone-100" onClick={() => setEditingCase(false)} type="button"><X size={20} /></button>
                  </header>
                  <form className="overflow-y-auto p-5" key={detailRevision} onSubmit={(event) => void handleSaveCase(event)}>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="grid gap-1.5 text-sm font-semibold text-ink">Case type
                        <select className="min-h-10 rounded-md border border-stone-300 bg-white px-3 font-normal" name="caseType" onChange={(event) => setEditCaseType(event.currentTarget.value as NonNullable<CaseRecordSummary['caseType']>)} required value={editCaseType}>
                          {caseTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                      </label>
                      {editCaseType === 'other' && (
                        <label className="grid gap-1.5 text-sm font-semibold text-ink">Specify case type
                          <input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" defaultValue={detail.otherCaseTypeDetail ?? ''} maxLength={160} minLength={2} name="otherCaseTypeDetail" required />
                        </label>
                      )}
                      <label className="grid gap-1.5 text-sm font-semibold text-ink">Status
                        <select className="min-h-10 rounded-md border border-stone-300 bg-white px-3 font-normal" defaultValue={detail.status} name="status">
                          {caseStatuses.map((status) => <option key={status.value} value={status.value}>{status.label}</option>)}
                        </select>
                      </label>
                      <label className="grid gap-1.5 text-sm font-semibold text-ink">Social worker
                        <select className="min-h-10 rounded-md border border-stone-300 bg-white px-3 font-normal" defaultValue={detail.assignedTo} name="assignedTo" required>
                          {assignees.map((worker) => <option key={worker.id} value={worker.id}>{worker.fullName}</option>)}
                        </select>
                      </label>
                      <label className="grid gap-1.5 text-sm font-semibold text-ink">Date family tracing was conducted
                        <input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" defaultValue={detail.familyTracingDate ?? ''} name="familyTracingDate" type="date" />
                      </label>
                      <label className="grid gap-1.5 text-sm font-semibold text-ink sm:col-span-2">Living situation
                        <input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" defaultValue={detail.livingSituation ?? ''} maxLength={2000} name="livingSituation" />
                      </label>
                      <label className="grid gap-1.5 text-sm font-semibold text-ink sm:col-span-2">Place found
                        <input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" defaultValue={detail.placeFound ?? ''} maxLength={500} name="placeFound" />
                      </label>
                      <label className="grid gap-1.5 text-sm font-semibold text-ink sm:col-span-2">Circumstances
                        <textarea className="min-h-20 rounded-md border border-stone-300 px-3 py-2 font-normal" defaultValue={detail.circumstances ?? detail.reason} maxLength={4000} name="circumstances" />
                      </label>
                      <label className="grid gap-1.5 text-sm font-semibold text-ink sm:col-span-2">Findings
                        <textarea className="min-h-24 rounded-md border border-stone-300 px-3 py-2 font-normal" defaultValue={detail.findings ?? ''} maxLength={4000} name="findings" />
                      </label>
                    </div>
                    <footer className="case-record-actions mt-5 flex flex-wrap justify-end gap-2 border-t border-stone-100 pt-4">
                      <button className="min-h-10 rounded-md border border-[#dfcccc] px-4 text-sm font-semibold text-stone-700" onClick={() => setEditingCase(false)} type="button">Cancel</button>
                      <button className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={saving} type="submit">
                        {saving && <LoaderCircle className="animate-spin" size={15} />}Save changes
                      </button>
                    </footer>
                  </form>
                </section>
              </div>
            )}
          </>
        )}
      </section>
    </MisLayout>
  )
}
