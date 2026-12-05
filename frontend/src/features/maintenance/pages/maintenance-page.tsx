import {
  AlertTriangle,
  CalendarDays,
  Check,
  ClipboardList,
  LoaderCircle,
  Plus,
  RefreshCw,
  Repeat2,
  Search,
  Send,
  Wrench,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { getStaffPermissions, restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../../mis/components/mis-layout'
import MisPageLoading from '../../mis/components/mis-page-loading'
import {
  createMaintenanceSchedule,
  getMaintenanceOverview,
  getMaintenanceReference,
  listMaintenanceSchedules,
  listMaintenanceTasks,
  submitMaintenanceReport,
  updateMaintenanceSchedule,
  updateMaintenanceTaskStatus,
  type MaintenanceOverview,
  type MaintenancePriority,
  type MaintenanceReference,
  type MaintenanceSchedule,
  type MaintenanceTask,
  type MaintenanceTaskType,
  type ScheduleInput,
} from '../api'

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'
type MaintenanceView = 'overview' | 'tasks' | 'schedules' | 'report'
type TaskActionItem = Pick<MaintenanceTask, 'id' | 'taskCode' | 'title' | 'assignedTo' | 'status'>

const taskTypes: Array<{ value: MaintenanceTaskType; label: string }> = [
  { value: 'bedding_change', label: 'Bedding change' },
  { value: 'room_cleaning', label: 'Room cleaning' },
  { value: 'disinfection', label: 'Disinfection' },
  { value: 'equipment_check', label: 'Equipment check' },
  { value: 'equipment_repair', label: 'Equipment repair' },
  { value: 'plumbing', label: 'Plumbing' },
  { value: 'electrical', label: 'Electrical' },
  { value: 'safety_check', label: 'Safety check' },
  { value: 'other', label: 'Other' },
]

const priorities: Array<{ value: MaintenancePriority; label: string }> = [
  { value: 'low', label: 'Low' },
  { value: 'medium', label: 'Medium' },
  { value: 'high', label: 'High' },
  { value: 'urgent', label: 'Urgent' },
]

const taskFilters = [
  { value: 'open', label: 'Open (next 14 days)' },
  { value: 'assigned', label: 'Assigned to me' },
  { value: 'today', label: 'Due today' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'completed', label: 'Completed' },
  { value: 'all', label: 'All tasks' },
]

function localDate(value = new Date()) {
  const date = new Date(value.getTime() - value.getTimezoneOffset() * 60_000)
  return date.toISOString().slice(0, 10)
}

function dateLabel(value: string | null | undefined) {
  if (!value) return '—'
  const date = new Date(`${value.slice(0, 10)}T00:00:00`)
  return Number.isNaN(date.getTime())
    ? '—'
    : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function taskTypeLabel(value: string, otherDetail?: string | null) {
  if (value === 'other') return otherDetail || 'Other'
  return taskTypes.find((type) => type.value === value)?.label ?? value.replaceAll('_', ' ')
}

function priorityLabel(value: string) {
  return priorities.find((priority) => priority.value === value)?.label ?? value
}

function targetLabel(schedule: MaintenanceSchedule) {
  if (schedule.appliesTo === 'all_rooms') return 'Every active room'
  if (schedule.appliesTo === 'room') return schedule.roomCode ?? 'Selected room'
  if (schedule.appliesTo === 'asset') {
    return [schedule.assetTag, schedule.assetName].filter(Boolean).join(' · ')
  }
  return 'Whole facility'
}

function recurrenceLabel(schedule: MaintenanceSchedule) {
  if (schedule.recurrence === 'weekly') {
    const weekday = schedule.weekday ?? 0
    return `Every ${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][weekday]}`
  }
  if (schedule.recurrence === 'monthly') return `Monthly on day ${schedule.dayOfMonth}`
  return `Every ${schedule.intervalDays} days`
}

function inputClass() {
  return 'min-h-10 rounded-md border border-stone-300 bg-white px-3 text-sm text-ink focus:border-wine-900 focus:outline-none focus:ring-1 focus:ring-wine-900'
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
      <span>
        {label} {required && <span className="text-red-700">*</span>}
      </span>
      {children}
      {hint && <span className="font-normal text-stone-500">{hint}</span>}
    </label>
  )
}

function Tabs({ active }: { active: MaintenanceView }) {
  const tabs: Array<{ value: MaintenanceView; label: string; icon: typeof CalendarDays; href: string }> = [
    { value: 'overview', label: 'Overview', icon: CalendarDays, href: '/mis/maintenance' },
    { value: 'tasks', label: 'Tasks', icon: ClipboardList, href: '/mis/maintenance/tasks' },
    { value: 'schedules', label: 'Recurring schedules', icon: Repeat2, href: '/mis/maintenance/schedules' },
    { value: 'report', label: 'Report an issue', icon: AlertTriangle, href: '/mis/maintenance/report' },
  ]
  return (
    <nav aria-label="Maintenance sections" className="flex gap-1 overflow-x-auto border-b border-rose-200">
      {tabs.map(({ value, label, icon: Icon, href }) => (
        <a
          aria-current={active === value ? 'page' : undefined}
          className={`inline-flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-xs font-semibold ${
            active === value
              ? 'border-wine-900 text-wine-900'
              : 'border-transparent text-stone-500 hover:text-wine-900'
          }`}
          href={href}
          key={value}
        >
          <Icon aria-hidden="true" size={15} />
          {label}
        </a>
      ))}
    </nav>
  )
}

function ScheduleDialog({
  schedule,
  reference,
  busy,
  onClose,
  onSubmit,
}: {
  schedule?: MaintenanceSchedule
  reference: MaintenanceReference
  busy: boolean
  onClose: () => void
  onSubmit: (input: ScheduleInput) => void
}) {
  const [form, setForm] = useState<ScheduleInput>(() =>
    schedule
      ? {
          title: schedule.title,
          taskType: schedule.taskType,
          taskTypeOtherDetail: schedule.taskTypeOtherDetail,
          appliesTo: schedule.appliesTo,
          roomId: schedule.roomId,
          assetId: schedule.assetId,
          recurrence: schedule.recurrence,
          weekday: schedule.weekday,
          dayOfMonth: schedule.dayOfMonth,
          intervalDays: schedule.intervalDays,
          startsOn: schedule.startsOn.slice(0, 10),
          endsOn: schedule.endsOn?.slice(0, 10) ?? null,
          assignedTo: schedule.assignedTo,
          instructions: schedule.instructions,
          active: schedule.active,
        }
      : {
          title: '',
          taskType: 'bedding_change',
          taskTypeOtherDetail: null,
          appliesTo: 'all_rooms',
          roomId: null,
          assetId: null,
          recurrence: 'weekly',
          weekday: 1,
          dayOfMonth: null,
          intervalDays: null,
          startsOn: localDate(),
          endsOn: null,
          assignedTo: null,
          instructions: '',
          active: true,
        },
  )

  function update<K extends keyof ScheduleInput>(key: K, value: ScheduleInput[K]) {
    setForm((current) => ({ ...current, [key]: value }))
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSubmit(form)
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-wine-950/45 p-4">
      <section
        aria-labelledby="schedule-dialog-title"
        aria-modal="true"
        className="my-auto max-h-[92vh] w-full max-w-2xl overflow-hidden rounded-xl border border-rose-100 bg-white shadow-xl"
        role="dialog"
      >
        <header className="flex items-center justify-between border-b border-rose-100 px-5 py-4">
          <div>
            <h2 className="font-bold text-ink" id="schedule-dialog-title">
              {schedule ? `Edit ${schedule.scheduleCode}` : 'New recurring schedule'}
            </h2>
            <p className="mt-1 text-xs text-stone-500">The system generates upcoming tasks from this rule.</p>
          </div>
          <button aria-label="Close schedule form" className="rounded-md p-1 text-stone-500 hover:bg-stone-100" onClick={onClose} type="button">
            <X size={18} />
          </button>
        </header>
        <form className="max-h-[calc(92vh-70px)] space-y-4 overflow-y-auto p-5" onSubmit={handleSubmit}>
          <Field label="Title" required>
            <input className={inputClass()} maxLength={160} onChange={(event) => update('title', event.target.value)} required value={form.title} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Type" required>
              <select
                className={inputClass()}
                onChange={(event) => {
                  const taskType = event.target.value as MaintenanceTaskType
                  update('taskType', taskType)
                  update('taskTypeOtherDetail', taskType === 'other' ? form.taskTypeOtherDetail : null)
                }}
                value={form.taskType}
              >
                {taskTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
              </select>
            </Field>
            <Field label="Applies to" required>
              <select
                className={inputClass()}
                onChange={(event) => {
                  const appliesTo = event.target.value as ScheduleInput['appliesTo']
                  setForm((current) => ({
                    ...current,
                    appliesTo,
                    roomId: appliesTo === 'room' ? current.roomId : null,
                    assetId: appliesTo === 'asset' ? current.assetId : null,
                  }))
                }}
                value={form.appliesTo}
              >
                <option value="all_rooms">Every active room (one task per room)</option>
                <option value="room">One room</option>
                <option value="asset">One equipment asset</option>
                <option value="facility">Whole facility (one task)</option>
              </select>
            </Field>
          </div>
          {form.taskType === 'other' && (
            <Field label="Specify the task type" required>
              <input className={inputClass()} maxLength={100} onChange={(event) => update('taskTypeOtherDetail', event.target.value)} required value={form.taskTypeOtherDetail ?? ''} />
            </Field>
          )}
          {form.appliesTo === 'room' && (
            <Field label="Room" required>
              <select className={inputClass()} onChange={(event) => update('roomId', event.target.value || null)} required value={form.roomId ?? ''}>
                <option value="">Choose a room</option>
                {reference.rooms.map((room) => <option key={room.id} value={room.id}>{room.roomCode} · {room.location}</option>)}
              </select>
            </Field>
          )}
          {form.appliesTo === 'asset' && (
            <Field label="Equipment" required>
              <select className={inputClass()} onChange={(event) => update('assetId', event.target.value || null)} required value={form.assetId ?? ''}>
                <option value="">Choose an asset</option>
                {reference.assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.assetTag} · {asset.name}</option>)}
              </select>
            </Field>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Repeats" required>
              <select
                className={inputClass()}
                onChange={(event) => {
                  const recurrence = event.target.value as ScheduleInput['recurrence']
                  setForm((current) => ({
                    ...current,
                    recurrence,
                    weekday: recurrence === 'weekly' ? current.weekday ?? 1 : null,
                    dayOfMonth: recurrence === 'monthly' ? current.dayOfMonth ?? 1 : null,
                    intervalDays: recurrence === 'every_n_days' ? current.intervalDays ?? 90 : null,
                  }))
                }}
                value={form.recurrence}
              >
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="every_n_days">Every set number of days</option>
              </select>
            </Field>
            {form.recurrence === 'weekly' && (
              <Field label="On" required>
                <select className={inputClass()} onChange={(event) => update('weekday', Number(event.target.value))} value={form.weekday ?? 1}>
                  {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((day, index) => <option key={day} value={index}>{day}</option>)}
                </select>
              </Field>
            )}
            {form.recurrence === 'monthly' && (
              <Field label="Day of month" required>
                <input className={inputClass()} max={31} min={1} onChange={(event) => update('dayOfMonth', Number(event.target.value))} required type="number" value={form.dayOfMonth ?? 1} />
              </Field>
            )}
            {form.recurrence === 'every_n_days' && (
              <Field label="Every how many days" required>
                <input className={inputClass()} max={365} min={1} onChange={(event) => update('intervalDays', Number(event.target.value))} required type="number" value={form.intervalDays ?? 90} />
              </Field>
            )}
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Starts" required>
              <input className={inputClass()} onChange={(event) => update('startsOn', event.target.value)} required type="date" value={form.startsOn} />
            </Field>
            <Field label="Ends (optional)">
              <input className={inputClass()} onChange={(event) => update('endsOn', event.target.value || null)} type="date" value={form.endsOn ?? ''} />
            </Field>
          </div>
          <Field label="Assign tasks to">
            <select className={inputClass()} onChange={(event) => update('assignedTo', event.target.value || null)} value={form.assignedTo ?? ''}>
              <option value="">Unassigned</option>
              {reference.staff.filter((staff) => ['maintenance', 'caregiver'].includes(staff.roleKey)).map((staff) => (
                <option key={staff.id} value={staff.id}>{staff.fullName} · {staff.roleKey.replaceAll('_', ' ')}</option>
              ))}
            </select>
          </Field>
          <Field label="Instructions">
            <textarea className={`${inputClass()} min-h-24 py-2`} maxLength={2000} onChange={(event) => update('instructions', event.target.value)} value={form.instructions} />
          </Field>
          {schedule && (
            <label className="flex items-center gap-2 text-sm text-stone-700">
              <input checked={form.active} onChange={(event) => update('active', event.target.checked)} type="checkbox" />
              Schedule active
            </label>
          )}
          <footer className="flex justify-end gap-2 border-t border-rose-100 pt-4">
            <button className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold" onClick={onClose} type="button">Cancel</button>
            <button className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={busy} type="submit">
              {busy && <LoaderCircle className="animate-spin" size={16} />}
              Save schedule
            </button>
          </footer>
        </form>
      </section>
    </div>
  )
}

function CompletionDialog({
  task,
  busy,
  onClose,
  onSubmit,
}: {
  task: TaskActionItem
  busy: boolean
  onClose: () => void
  onSubmit: (note: string) => void
}) {
  const [note, setNote] = useState('')
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-wine-950/45 p-4">
      <section aria-labelledby="complete-dialog-title" aria-modal="true" className="w-full max-w-lg rounded-xl border border-rose-100 bg-white shadow-xl" role="dialog">
        <header className="flex items-center justify-between border-b border-rose-100 px-5 py-4">
          <div>
            <h2 className="font-bold text-ink" id="complete-dialog-title">Complete {task.taskCode}</h2>
            <p className="mt-1 text-xs text-stone-500">{task.title}</p>
          </div>
          <button aria-label="Close completion form" className="rounded-md p-1 text-stone-500 hover:bg-stone-100" onClick={onClose} type="button"><X size={18} /></button>
        </header>
        <form className="space-y-4 p-5" onSubmit={(event) => { event.preventDefault(); onSubmit(note.trim()) }}>
          <Field label="Work completed" required>
            <textarea autoFocus className={`${inputClass()} min-h-28 py-2`} maxLength={2000} minLength={2} onChange={(event) => setNote(event.target.value)} required value={note} />
          </Field>
          <footer className="flex justify-end gap-2 border-t border-rose-100 pt-4">
            <button className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold" onClick={onClose} type="button">Cancel</button>
            <button className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={busy || note.trim().length < 2} type="submit">
              {busy && <LoaderCircle className="animate-spin" size={16} />}
              <Check size={15} /> Complete task
            </button>
          </footer>
        </form>
      </section>
    </div>
  )
}

export default function MaintenancePage() {
  const path = window.location.pathname
  const requestedTaskView = new URLSearchParams(window.location.search).get('view')
  const initialTaskView = taskFilters.find((filter) => filter.value === requestedTaskView)?.value ?? 'open'
  const view: MaintenanceView = path.endsWith('/tasks')
    ? 'tasks'
    : path.endsWith('/schedules')
      ? 'schedules'
      : path.endsWith('/report')
        ? 'report'
        : 'overview'
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [permissions, setPermissions] = useState<string[]>([])
  const [reference, setReference] = useState<MaintenanceReference | null>(null)
  const [overview, setOverview] = useState<MaintenanceOverview | null>(null)
  const [tasks, setTasks] = useState<MaintenanceTask[]>([])
  const [schedules, setSchedules] = useState<MaintenanceSchedule[]>([])
  const [taskView, setTaskView] = useState(initialTaskView)
  const [taskOrigin, setTaskOrigin] = useState('')
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [taskTypeFilter, setTaskTypeFilter] = useState('')
  const [dialogSchedule, setDialogSchedule] = useState<MaintenanceSchedule | null | undefined>()
  const [completionTask, setCompletionTask] = useState<TaskActionItem | null>(null)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState('')
  const [loadError, setLoadError] = useState('')
  const isManager = permissions.includes('maintenance.manage')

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
        if (!grantedPermissions.includes('maintenance.view')) {
          setPageState('forbidden')
          return
        }
        setPermissions(grantedPermissions)
        setPageState('ready')
      } catch (error) {
        if (!active) return
        setPageState('error')
        setLoadError(error instanceof Error ? error.message : 'Maintenance access could not be initialized.')
      }
    }

    void initialize()
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!session) return
    let active = true
    const load = async () => {
      try {
        setLoadError('')
        const refs = await getMaintenanceReference()
        if (!active) return
        setReference(refs)
        if (view === 'overview') setOverview(await getMaintenanceOverview())
        if (view === 'tasks') {
          const result = await listMaintenanceTasks({
            view: taskView,
            origin: taskOrigin || undefined,
            search: debouncedSearch.trim() || undefined,
          })
          setTasks(taskTypeFilter ? result.filter((task) => task.taskType === taskTypeFilter) : result)
        }
        if (view === 'schedules') {
          if (!isManager) {
            setPageState('forbidden')
            return
          }
          setSchedules(await listMaintenanceSchedules())
        }
        setPageState('ready')
      } catch (error) {
        if (!active) return
        setLoadError(error instanceof Error ? error.message : 'Maintenance data could not be loaded.')
        setPageState('error')
      }
    }
    void load()
    return () => { active = false }
  }, [session, view, taskView, taskOrigin, debouncedSearch, taskTypeFilter, isManager])

  async function handleSignOut() {
    try {
      await signOut()
      window.location.assign('/mis/login')
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Sign out could not be completed.')
    }
  }

  async function reload() {
    if (!session) return
    try {
      if (view === 'overview') setOverview(await getMaintenanceOverview())
      if (view === 'tasks') {
        const result = await listMaintenanceTasks({
          view: taskView,
          origin: taskOrigin || undefined,
          search: debouncedSearch.trim() || undefined,
        })
        setTasks(taskTypeFilter ? result.filter((task) => task.taskType === taskTypeFilter) : result)
      }
      if (view === 'schedules') setSchedules(await listMaintenanceSchedules())
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'Maintenance data could not be refreshed.')
    }
  }

  async function saveSchedule(input: ScheduleInput) {
    setBusy(true)
    setFeedback('')
    try {
      if (dialogSchedule) {
        await updateMaintenanceSchedule(dialogSchedule.id, input)
        setFeedback('The recurring schedule was updated.')
      } else {
        const result = await createMaintenanceSchedule(input)
        setFeedback(`Schedule ${result.schedule.scheduleCode} was created.`)
      }
      setDialogSchedule(undefined)
      await reload()
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'The recurring schedule could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  async function changeTaskStatus(task: TaskActionItem, status: 'in_progress' | 'completed', note: string | null = null) {
    setBusy(true)
    setFeedback('')
    try {
      await updateMaintenanceTaskStatus(task.id, status, note)
      setCompletionTask(null)
      setFeedback(status === 'completed' ? `${task.taskCode} was completed.` : `${task.taskCode} was started.`)
      await reload()
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'The task status could not be updated.')
    } finally {
      setBusy(false)
    }
  }

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const formData = new FormData(form)
    const taskType = String(formData.get('taskType')) as MaintenanceTaskType
    setBusy(true)
    setFeedback('')
    try {
      const result = await submitMaintenanceReport({
        origin: String(formData.get('origin')) as 'issue_report' | 'one_time',
        title: String(formData.get('title')).trim(),
        taskType,
        taskTypeOtherDetail: taskType === 'other' ? String(formData.get('taskTypeOtherDetail')).trim() : null,
        roomId: String(formData.get('roomId') || '') || null,
        assetId: String(formData.get('assetId') || '') || null,
        priority: String(formData.get('priority')) as MaintenancePriority,
        dueOn: String(formData.get('dueOn')),
        assignedTo: String(formData.get('assignedTo') || '') || null,
        details: String(formData.get('details')).trim(),
      })
      setFeedback(`Task ${result.task.taskCode} was recorded.`)
      form.reset()
      await reload()
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : 'The maintenance report could not be submitted.')
    } finally {
      setBusy(false)
    }
  }

  const currentLabel = view === 'report' ? 'Report an issue' : view === 'schedules' ? 'Schedules' : view === 'tasks' ? 'Tasks' : 'Maintenance'

  if (pageState === 'loading') {
    return <MisPageLoading activeItem="maintenance" breadcrumbs={['Business Operations', 'Maintenance']} label="Loading maintenance" onSignOut={() => void handleSignOut()} session={session} />
  }

  if (pageState === 'forbidden') {
    return (
      <MisLayout activeItem="maintenance" breadcrumbs={['Business Operations', 'Maintenance']} onSignOut={() => void handleSignOut()} session={session!}>
        <section className="rounded-xl border border-rose-100 bg-white p-8">
          <h1 className="text-xl font-bold">Access restricted</h1>
          <p className="mt-2 text-sm text-stone-600">Recurring schedules are available to administrators and maintenance staff.</p>
        </section>
      </MisLayout>
    )
  }

  if (pageState === 'error') {
    return (
      <MisLayout activeItem="maintenance" breadcrumbs={['Business Operations', 'Maintenance']} onSignOut={() => void handleSignOut()} session={session!}>
        <section className="rounded-xl border border-red-200 bg-white p-6">
          <h1 className="font-bold text-red-800">Maintenance could not be loaded</h1>
          <p className="mt-2 text-sm text-stone-600">{loadError}</p>
        </section>
      </MisLayout>
    )
  }

  const activeReference = reference ?? { rooms: [], assets: [], staff: [] }

  return (
    <MisLayout
      activeItem="maintenance"
      breadcrumbs={['Business Operations', 'Maintenance', ...(view === 'overview' ? [] : [currentLabel])]}
      onSignOut={() => void handleSignOut()}
      session={session!}
    >
      <div className="mx-auto max-w-[1500px] space-y-5">
        <header className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.12em] text-wine-900">Business operations</p>
            <h1 className="mt-1 text-2xl font-bold text-ink">Maintenance</h1>
            <p className="mt-1 max-w-3xl text-sm text-stone-600">
              Recurring room care and equipment upkeep generate tasks automatically. Report unplanned problems here.
            </p>
          </div>
          <button className="inline-flex min-h-10 items-center gap-2 rounded-md border border-stone-300 bg-white px-3 text-sm font-semibold text-wine-900 hover:bg-rose-50" onClick={() => void reload()} type="button">
            <RefreshCw size={15} /> Refresh
          </button>
        </header>
        <Tabs active={view} />
        {feedback && (
          <div aria-live="polite" className={`rounded-md border px-4 py-3 text-sm ${feedback.toLowerCase().includes('could not') || feedback.toLowerCase().includes('cannot') || feedback.toLowerCase().includes('not enough') ? 'border-red-200 bg-red-50 text-red-800' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
            {feedback}
          </div>
        )}
        {view === 'overview' && overview && (
          <MaintenanceOverviewView
            data={overview}
            isManager={isManager}
            session={session!}
            onReport={() => window.location.assign('/mis/maintenance/report')}
            onStart={(task) => void changeTaskStatus(task, 'in_progress')}
            onComplete={(task) => setCompletionTask(task)}
          />
        )}
        {view === 'tasks' && (
          <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
            <div className="flex flex-wrap items-center gap-2 border-b border-rose-100 p-3">
              <label className="relative min-w-48 flex-1 sm:max-w-64">
                <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" size={15} />
                <input aria-label="Search tasks" className={`${inputClass()} w-full pl-9`} onChange={(event) => setSearch(event.target.value)} placeholder="Search task, room or equipment" value={search} />
              </label>
              <select aria-label="Task status filter" className={inputClass()} onChange={(event) => setTaskView(event.target.value)} value={taskView}>
                {taskFilters.map((filter) => <option key={filter.value} value={filter.value}>{filter.label}</option>)}
              </select>
              <select aria-label="Task origin filter" className={inputClass()} onChange={(event) => setTaskOrigin(event.target.value)} value={taskOrigin}>
                <option value="">All origins</option>
                <option value="scheduled">Scheduled</option>
                <option value="issue_report">Issue report</option>
                <option value="one_time">One-time task</option>
              </select>
              <select aria-label="Task type filter" className={inputClass()} onChange={(event) => setTaskTypeFilter(event.target.value)} value={taskTypeFilter}>
                <option value="">All types</option>
                {taskTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
              </select>
              <button className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-3 text-sm font-semibold text-white" onClick={() => window.location.assign('/mis/maintenance/report')} type="button"><Plus size={15} /> Report an issue</button>
            </div>
            <MaintenanceTaskTable
              tasks={tasks}
              session={session!}
              isManager={isManager}
              onStart={(task) => void changeTaskStatus(task, 'in_progress')}
              onComplete={(task) => setCompletionTask(task)}
            />
          </section>
        )}
        {view === 'schedules' && isManager && (
          <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
            <div className="flex items-center justify-between border-b border-rose-100 px-4 py-3">
              <div>
                <h2 className="font-semibold text-ink">Recurring schedules</h2>
                <p className="mt-1 text-xs text-stone-500">Active schedules create the next 14 days of tasks whenever maintenance data is opened.</p>
              </div>
              <button className="inline-flex min-h-9 items-center gap-2 rounded-md bg-wine-900 px-3 text-sm font-semibold text-white" onClick={() => setDialogSchedule(null)} type="button"><Plus size={15} /> New schedule</button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-left text-xs">
                <thead className="bg-rose-50 text-stone-600">
                  <tr>{['Code', 'Schedule', 'Applies to', 'Repeats', 'Assigned to', 'Next due', 'Active', ''].map((label) => <th className="px-3 py-3 font-semibold" key={label}>{label}</th>)}</tr>
                </thead>
                <tbody>
                  {schedules.map((schedule) => (
                    <tr className="border-t border-rose-100" key={schedule.id}>
                      <td className="px-3 py-3">{schedule.scheduleCode}</td>
                      <td className="px-3 py-3"><strong className="block text-ink">{schedule.title}</strong><span className="text-stone-500">{taskTypeLabel(schedule.taskType, schedule.taskTypeOtherDetail)}</span></td>
                      <td className="px-3 py-3">{targetLabel(schedule)}</td>
                      <td className="px-3 py-3">{recurrenceLabel(schedule)}</td>
                      <td className="px-3 py-3">{schedule.assignedName ?? 'Unassigned'}</td>
                      <td className="px-3 py-3">{dateLabel(schedule.nextDue)}</td>
                      <td className="px-3 py-3">
                        <button aria-label={`${schedule.active ? 'Deactivate' : 'Activate'} ${schedule.scheduleCode}`} aria-pressed={schedule.active} className={`relative h-5 w-9 rounded-full transition ${schedule.active ? 'bg-emerald-700' : 'bg-stone-300'}`} onClick={() => {
                          const input: ScheduleInput = {
                            title: schedule.title, taskType: schedule.taskType, taskTypeOtherDetail: schedule.taskTypeOtherDetail,
                            appliesTo: schedule.appliesTo, roomId: schedule.roomId, assetId: schedule.assetId,
                            recurrence: schedule.recurrence, weekday: schedule.weekday, dayOfMonth: schedule.dayOfMonth,
                            intervalDays: schedule.intervalDays, startsOn: schedule.startsOn.slice(0, 10),
                            endsOn: schedule.endsOn?.slice(0, 10) ?? null, assignedTo: schedule.assignedTo,
                            instructions: schedule.instructions, active: !schedule.active,
                          }
                          void updateMaintenanceSchedule(schedule.id, input).then(() => reload()).catch((error: unknown) => setFeedback(error instanceof Error ? error.message : 'The schedule status could not be changed.'))
                        }} type="button"><span className={`absolute top-0.5 size-4 rounded-full bg-white transition ${schedule.active ? 'left-4' : 'left-0.5'}`} /></button>
                      </td>
                      <td className="px-3 py-3"><button className="font-semibold text-wine-900 hover:underline" onClick={() => setDialogSchedule(schedule)} type="button">Edit</button></td>
                    </tr>
                  ))}
                  {schedules.length === 0 && <tr><td className="px-4 py-10 text-center text-stone-500" colSpan={8}>No recurring schedules yet.</td></tr>}
                </tbody>
              </table>
            </div>
          </section>
        )}
        {view === 'report' && (
          <MaintenanceReportForm
            reference={activeReference}
            busy={busy}
            onSubmit={(event) => void submitReport(event)}
          />
        )}
      </div>
      {dialogSchedule !== undefined && reference && (
        <ScheduleDialog
          busy={busy}
          onClose={() => setDialogSchedule(undefined)}
          onSubmit={(input) => void saveSchedule(input)}
          reference={reference}
          schedule={dialogSchedule ?? undefined}
        />
      )}
      {completionTask && (
        <CompletionDialog
          busy={busy}
          onClose={() => setCompletionTask(null)}
          onSubmit={(note) => void changeTaskStatus(completionTask, 'completed', note)}
          task={completionTask}
        />
      )}
    </MisLayout>
  )
}

function MaintenanceOverviewView({
  data,
  isManager,
  session,
  onReport,
  onStart,
  onComplete,
}: {
  data: MaintenanceOverview
  isManager: boolean
  session: AuthSession
  onReport: () => void
  onStart: (task: TaskActionItem) => void
  onComplete: (task: TaskActionItem) => void
}) {
  const [today] = useState(() => new Date())
  const days = useMemo(() => {
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(today)
      date.setDate(today.getDate() + index)
      const key = localDate(date)
      return {
        key,
        day: date.toLocaleDateString(undefined, { weekday: 'short' }),
        label: date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        tasks: data.week.filter((task) => task.dueOn.slice(0, 10) === key),
      }
    })
  }, [data.week, today])
  return (
    <div className="space-y-5">
      <section className="grid overflow-hidden rounded-lg border border-rose-100 bg-white sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Due today" value={data.summary.dueToday} detail="Open or in progress" icon={<CalendarDays size={16} />} />
        <Metric label="Overdue" value={data.summary.overdue} detail="Not completed on the due date" danger icon={<AlertTriangle size={16} />} />
        <Metric label="Open issue reports" value={data.summary.openIssues} detail="Unplanned repairs or faults" icon={<Wrench size={16} />} />
        <Metric label="Completed this week" value={data.summary.completedThisWeek} detail={`${data.summary.scheduledThisWeek} scheduled in the next 7 days`} icon={<Check size={16} />} />
      </section>
      <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
        <div className="border-b border-rose-100 px-4 py-3">
          <h2 className="font-semibold text-ink">This week</h2>
          <p className="mt-1 text-xs text-stone-500">Scheduled tasks appear automatically from active schedules.</p>
        </div>
        <div className="grid grid-cols-1 divide-y divide-rose-100 sm:grid-cols-2 sm:divide-x sm:divide-y-0 md:grid-cols-4 xl:grid-cols-7">
          {days.map((day) => (
            <div className="min-h-36 p-3" key={day.key}>
              <div className="flex justify-between gap-2 text-xs">
                <span className="text-stone-500">{day.day}</span>
                <strong>{day.label}</strong>
              </div>
              <div className="mt-3 space-y-2">
                {day.tasks.map((task) => (
                  <div className="rounded-md border-l-2 border-blue-700 bg-rose-50/70 p-2 text-[11px]" key={task.id}>
                    <strong className="block">{task.title}</strong>
                    <span className="text-stone-500">{task.roomCode ?? task.assetName ?? 'Facility'}</span>
                  </div>
                ))}
                {day.tasks.length === 0 && <p className="mt-5 text-xs text-stone-400">—</p>}
              </div>
            </div>
          ))}
        </div>
      </section>
      <div className="grid gap-5 xl:grid-cols-2">
        <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
          <header className="flex items-center justify-between border-b border-rose-100 px-4 py-3">
            <h2 className="font-semibold text-ink">Overdue</h2>
            <a className="text-xs font-semibold text-wine-900 hover:underline" href="/mis/maintenance/tasks?view=overdue">All tasks</a>
          </header>
          {data.overdue.length === 0 ? <p className="px-4 py-8 text-sm text-stone-500">No overdue maintenance tasks.</p> : (
            <div className="divide-y divide-rose-100">
              {data.overdue.map((task) => (
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3" key={task.id}>
                  <div className="min-w-0">
                    <strong className="block text-sm">{task.title}</strong>
                    <span className="text-xs text-stone-500">{[task.roomCode, task.assetName, task.assignedName].filter(Boolean).join(' · ') || 'Unassigned'}</span>
                  </div>
                  <span className="text-xs font-semibold text-red-700">Due {dateLabel(task.dueOn)}</span>
                  <TaskAction
                    task={{ id: task.id, taskCode: task.taskCode, title: task.title, assignedTo: task.assignedTo, status: task.status }}
                    isManager={isManager}
                    staffId={session.staff.id}
                    onStart={onStart}
                    onComplete={onComplete}
                  />
                </div>
              ))}
            </div>
          )}
        </section>
        <section className="overflow-hidden rounded-lg border border-rose-100 bg-white">
          <header className="flex items-center justify-between border-b border-rose-100 px-4 py-3">
            <h2 className="font-semibold text-ink">Open issue reports</h2>
            <button className="rounded-md border border-stone-300 px-3 py-1.5 text-xs font-semibold text-wine-900 hover:bg-rose-50" onClick={onReport} type="button"><Plus className="mr-1 inline" size={14} /> Report an issue</button>
          </header>
          {data.issues.length === 0 ? <p className="px-4 py-8 text-sm text-stone-500">No open issue reports.</p> : (
            <div className="divide-y divide-rose-100">
              {data.issues.map((task) => (
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3" key={task.id}>
                  <div className="min-w-0">
                    <strong className="block text-sm">{task.taskCode} · {task.title}</strong>
                    <span className="text-xs text-stone-500">{[task.roomCode, task.assetName, task.assignedName].filter(Boolean).join(' · ') || 'Unassigned'}</span>
                  </div>
                  <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${task.priority === 'high' || task.priority === 'urgent' ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-800'}`}>{priorityLabel(task.priority)}</span>
                  <TaskAction
                    task={{ id: task.id, taskCode: task.taskCode, title: task.title, assignedTo: task.assignedTo, status: task.status }}
                    isManager={isManager}
                    staffId={session.staff.id}
                    onStart={onStart}
                    onComplete={onComplete}
                  />
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}

function Metric({
  label,
  value,
  detail,
  icon,
  danger = false,
}: {
  label: string
  value: number
  detail: string
  icon: ReactNode
  danger?: boolean
}) {
  return (
    <div className="border-b border-rose-100 px-4 py-3 last:border-b-0 sm:border-r sm:last:border-r-0 xl:border-b-0">
      <div className="flex items-center gap-2 text-xs text-stone-600">
        <span className="grid size-7 place-items-center rounded-md bg-rose-50 text-wine-900">{icon}</span>
        {label}
      </div>
      <p className={`mt-1 text-2xl font-bold ${danger && value > 0 ? 'text-red-700' : 'text-ink'}`}>{value}</p>
      <p className="mt-1 text-xs text-stone-500">{detail}</p>
    </div>
  )
}

function TaskAction({
  task,
  isManager,
  staffId,
  onStart,
  onComplete,
}: {
  task: TaskActionItem
  isManager: boolean
  staffId: string
  onStart: (task: TaskActionItem) => void
  onComplete: (task: TaskActionItem) => void
}) {
  if ((!isManager && task.assignedTo !== staffId) || !['open', 'in_progress'].includes(task.status)) return null
  return task.status === 'open' ? (
    <button className="inline-flex items-center gap-1 rounded-md border border-stone-300 px-2.5 py-1.5 text-xs font-semibold text-wine-900 hover:bg-rose-50" onClick={() => onStart(task)} type="button">
      Start
    </button>
  ) : (
    <button className="inline-flex items-center gap-1 rounded-md bg-wine-900 px-2.5 py-1.5 text-xs font-semibold text-white" onClick={() => onComplete(task)} type="button">
      <Check size={13} /> Complete
    </button>
  )
}

function MaintenanceTaskTable({
  tasks,
  session,
  isManager,
  onStart,
  onComplete,
}: {
  tasks: MaintenanceTask[]
  session: AuthSession
  isManager: boolean
  onStart: (task: TaskActionItem) => void
  onComplete: (task: TaskActionItem) => void
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[1000px] text-left text-xs">
        <thead className="bg-rose-50 text-stone-600">
          <tr>{['Task', 'Work', 'Type', 'Origin', 'Priority', 'Due', 'Assigned to', 'Status', ''].map((label) => <th className="px-3 py-3 font-semibold" key={label}>{label}</th>)}</tr>
        </thead>
        <tbody>
          {tasks.map((task) => (
            <tr className="border-t border-rose-100" key={task.id}>
              <td className="px-3 py-3 font-semibold">{task.taskCode}</td>
              <td className="px-3 py-3"><strong className="block text-ink">{task.title}</strong><span className="text-stone-500">{task.roomCode ?? task.assetName ?? 'Facility'}</span></td>
              <td className="px-3 py-3">{taskTypeLabel(task.taskType, task.taskTypeOtherDetail)}</td>
              <td className="px-3 py-3">{task.origin.replaceAll('_', ' ')}</td>
              <td className="px-3 py-3">{priorityLabel(task.priority)}</td>
              <td className="px-3 py-3">{dateLabel(task.dueOn)}</td>
              <td className="px-3 py-3">{task.assignedName ?? 'Unassigned'}</td>
              <td className="px-3 py-3">
                <span className={`rounded-full px-2.5 py-1 font-semibold ${task.status === 'completed' ? 'bg-emerald-50 text-emerald-800' : task.status === 'cancelled' ? 'bg-stone-100 text-stone-600' : task.dueOn.slice(0, 10) < localDate() ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-800'}`}>
                  {task.status === 'in_progress' ? 'In progress' : task.status.replaceAll('_', ' ')}
                </span>
              </td>
              <td className="px-3 py-3">
                <TaskAction task={task} isManager={isManager} staffId={session.staff.id} onStart={onStart} onComplete={onComplete} />
              </td>
            </tr>
          ))}
          {tasks.length === 0 && <tr><td className="px-4 py-12 text-center text-stone-500" colSpan={9}>No tasks match these filters.</td></tr>}
        </tbody>
      </table>
    </div>
  )
}

function MaintenanceReportForm({
  reference,
  busy,
  onSubmit,
}: {
  reference: MaintenanceReference
  busy: boolean
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  const [taskType, setTaskType] = useState<MaintenanceTaskType>('equipment_repair')
  const [origin, setOrigin] = useState<'issue_report' | 'one_time'>('issue_report')
  const [priority, setPriority] = useState<MaintenancePriority>('medium')
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,2fr)_minmax(250px,0.8fr)]">
      <form className="space-y-4 rounded-lg border border-rose-100 bg-white p-4 sm:p-5" onSubmit={onSubmit}>
        <header>
          <h2 className="font-semibold text-ink">Report an issue</h2>
          <p className="mt-1 text-xs text-stone-500">For unplanned problems such as broken equipment, leaks or electrical faults.</p>
          <div className="mt-3 flex gap-2">
            {(['issue_report', 'one_time'] as const).map((value) => (
              <button aria-pressed={origin === value} className={`rounded-full border px-3 py-1.5 text-xs font-semibold ${origin === value ? 'border-wine-900 bg-wine-900 text-white' : 'border-stone-300 text-stone-700'}`} key={value} onClick={() => setOrigin(value)} type="button">
                {value === 'issue_report' ? 'Issue report' : 'One-time task'}
              </button>
            ))}
          </div>
          <input name="origin" type="hidden" value={origin} />
        </header>
        <Field label="What needs work?" required>
          <input className={inputClass()} maxLength={160} name="title" placeholder="e.g. Wheelchair brake does not lock" required />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Type" required>
            <select className={inputClass()} name="taskType" onChange={(event) => setTaskType(event.target.value as MaintenanceTaskType)} value={taskType}>
              {taskTypes.map((type) => <option key={type.value} value={type.value}>{type.label}</option>)}
            </select>
          </Field>
          <Field label="Equipment (optional)">
            <select className={inputClass()} name="assetId" defaultValue="">
              <option value="">Not equipment-specific</option>
              {reference.assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.assetTag} · {asset.name}</option>)}
            </select>
          </Field>
          {taskType === 'other' && (
            <Field label="Specify the work type" required>
              <input className={inputClass()} maxLength={100} minLength={2} name="taskTypeOtherDetail" required />
            </Field>
          )}
          <Field label="Room (optional)">
            <select className={inputClass()} name="roomId" defaultValue="">
              <option value="">Not room-specific</option>
              {reference.rooms.map((room) => <option key={room.id} value={room.id}>{room.roomCode} · {room.location}</option>)}
            </select>
          </Field>
          <Field label="Priority" required hint={priority === 'low' ? 'Can be planned for routine work.' : priority === 'medium' ? 'Fix within a few days.' : 'Needs prompt attention.'}>
            <select className={inputClass()} name="priority" onChange={(event) => setPriority(event.target.value as MaintenancePriority)} value={priority}>
              {priorities.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
            </select>
          </Field>
          <Field label="Due date" required>
            <input className={inputClass()} min={localDate()} name="dueOn" required type="date" defaultValue={localDate()} />
          </Field>
          <Field label="Assign to">
            <select className={inputClass()} name="assignedTo" defaultValue="">
              <option value="">Unassigned</option>
              {reference.staff.filter((staff) => ['maintenance', 'caregiver'].includes(staff.roleKey)).map((staff) => <option key={staff.id} value={staff.id}>{staff.fullName} · {staff.roleKey.replaceAll('_', ' ')}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Details" required hint="Include where it is, what happened and when it started.">
          <textarea className={`${inputClass()} min-h-28 py-2`} maxLength={4000} minLength={2} name="details" required />
        </Field>
        <footer className="flex justify-end border-t border-rose-100 pt-4">
          <button className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={busy} type="submit">
            {busy ? <LoaderCircle className="animate-spin" size={16} /> : <Send size={15} />}
            Submit report
          </button>
        </footer>
      </form>
      <aside className="h-fit rounded-lg border border-rose-100 bg-white p-4">
        <h2 className="font-semibold text-ink">What happens next</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-6 text-stone-600">
          <li>The report becomes a maintenance task assigned to the person selected.</li>
          <li>Equipment with medium or higher priority is marked as under maintenance.</li>
          <li>The assignee starts and completes the task with a completion note.</li>
          <li>The task and any asset status changes remain in the history.</li>
        </ol>
        <p className="mt-4 border-t border-rose-100 pt-3 text-xs leading-5 text-stone-500">
          Routine room work, such as bedding changes, is generated from recurring schedules instead.
        </p>
      </aside>
    </div>
  )
}
