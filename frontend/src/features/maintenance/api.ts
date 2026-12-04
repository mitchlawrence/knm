import { authenticatedFetch } from '../auth/api'

export type MaintenanceTaskType =
  | 'bedding_change'
  | 'room_cleaning'
  | 'disinfection'
  | 'equipment_check'
  | 'equipment_repair'
  | 'plumbing'
  | 'electrical'
  | 'safety_check'
  | 'other'

export type MaintenancePriority = 'low' | 'medium' | 'high' | 'urgent'
export type MaintenanceTaskStatus = 'open' | 'in_progress' | 'completed' | 'cancelled'
export type MaintenanceOrigin = 'scheduled' | 'issue_report' | 'one_time'

export interface MaintenanceTask {
  id: string
  taskCode: string
  title: string
  taskType: MaintenanceTaskType
  taskTypeOtherDetail: string | null
  origin: MaintenanceOrigin
  priority: MaintenancePriority
  dueOn: string
  status: MaintenanceTaskStatus
  details: string
  assignedTo: string | null
  assignedName: string | null
  createdBy: string
  roomId: string | null
  roomCode: string | null
  assetId: string | null
  assetTag: string | null
  assetName: string | null
  completionNote: string | null
  completedAt: string | null
  createdAt: string
}

export interface MaintenanceSchedule {
  id: string
  scheduleCode: string
  title: string
  taskType: MaintenanceTaskType
  taskTypeOtherDetail: string | null
  appliesTo: 'all_rooms' | 'room' | 'asset' | 'facility'
  roomId: string | null
  roomCode: string | null
  assetId: string | null
  assetTag: string | null
  assetName: string | null
  recurrence: 'weekly' | 'monthly' | 'every_n_days'
  weekday: number | null
  dayOfMonth: number | null
  intervalDays: number | null
  startsOn: string
  endsOn: string | null
  assignedTo: string | null
  assignedName: string | null
  instructions: string
  active: boolean
  nextDue: string | null
}

export interface MaintenanceReference {
  rooms: Array<{ id: string; roomCode: string; location: string }>
  assets: Array<{ id: string; assetTag: string; name: string; status: string }>
  staff: Array<{ id: string; fullName: string; roleKey: string }>
}

export interface MaintenanceOverview {
  summary: {
    dueToday: number
    overdue: number
    openIssues: number
    completedThisWeek: number
    scheduledThisWeek: number
  }
  week: Array<{
    id: string
    taskCode: string
    title: string
    taskType: MaintenanceTaskType
    dueOn: string
    status: MaintenanceTaskStatus
    assignedTo: string | null
    roomCode: string | null
    assetTag: string | null
    assetName: string | null
  }>
  overdue: Array<{
    id: string
    taskCode: string
    title: string
    taskType: MaintenanceTaskType
    dueOn: string
    status: MaintenanceTaskStatus
    assignedTo: string | null
    assignedName: string | null
    roomCode: string | null
    assetTag: string | null
    assetName: string | null
  }>
  issues: Array<{
    id: string
    taskCode: string
    title: string
    priority: MaintenancePriority
    dueOn: string
    status: MaintenanceTaskStatus
    assignedTo: string | null
    details: string
    createdAt: string
    assignedName: string | null
    roomCode: string | null
    assetTag: string | null
    assetName: string | null
  }>
}

export interface ScheduleInput {
  title: string
  taskType: MaintenanceTaskType
  taskTypeOtherDetail: string | null
  appliesTo: MaintenanceSchedule['appliesTo']
  roomId: string | null
  assetId: string | null
  recurrence: MaintenanceSchedule['recurrence']
  weekday: number | null
  dayOfMonth: number | null
  intervalDays: number | null
  startsOn: string
  endsOn: string | null
  assignedTo: string | null
  instructions: string
  active: boolean
}

export interface MaintenanceReportInput {
  origin: 'issue_report' | 'one_time'
  title: string
  taskType: MaintenanceTaskType
  taskTypeOtherDetail: string | null
  roomId: string | null
  assetId: string | null
  priority: MaintenancePriority
  dueOn: string
  assignedTo: string | null
  details: string
}

async function requestMaintenanceApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedFetch(`/api/mis/maintenance${path}`, init)
  const result = (await response.json()) as T & { error?: string }
  if (!response.ok) {
    throw new Error(result.error ?? 'The maintenance request could not be completed.')
  }
  return result
}

function jsonBody(value: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  }
}

export async function getMaintenanceReference() {
  return requestMaintenanceApi<MaintenanceReference>('/reference')
}

export async function getMaintenanceOverview() {
  return requestMaintenanceApi<MaintenanceOverview>('/overview')
}

export async function listMaintenanceTasks(filters: {
  view?: string
  origin?: string
  search?: string
} = {}) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value)
  }
  const result = await requestMaintenanceApi<{ tasks: MaintenanceTask[] }>(
    `/tasks${query.size ? `?${query.toString()}` : ''}`,
  )
  return result.tasks
}

export async function listMaintenanceSchedules() {
  const result = await requestMaintenanceApi<{ schedules: MaintenanceSchedule[] }>('/schedules')
  return result.schedules
}

export async function createMaintenanceSchedule(input: ScheduleInput) {
  return requestMaintenanceApi<{ schedule: Pick<MaintenanceSchedule, 'id' | 'scheduleCode' | 'title'> }>(
    '/schedules',
    jsonBody(input),
  )
}

export async function updateMaintenanceSchedule(id: string, input: ScheduleInput) {
  return requestMaintenanceApi<{ message: string }>(`/schedules/${encodeURIComponent(id)}`, {
    ...jsonBody(input),
    method: 'PATCH',
  })
}

export async function submitMaintenanceReport(input: MaintenanceReportInput) {
  return requestMaintenanceApi<{ task: Pick<MaintenanceTask, 'id' | 'taskCode' | 'title' | 'status'> }>(
    '/reports',
    jsonBody(input),
  )
}

export async function updateMaintenanceTaskStatus(
  id: string,
  status: 'in_progress' | 'completed' | 'cancelled',
  note: string | null,
) {
  return requestMaintenanceApi<{ task: Pick<MaintenanceTask, 'id' | 'taskCode' | 'status'> }>(
    `/tasks/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, note }),
    },
  )
}
