import { authenticatedFetch, requestPasswordReset } from '../auth/api'

export type StaffRoleKey =
  | 'admin'
  | 'social_worker'
  | 'caregiver'
  | 'nurse'
  | 'finance'
  | 'maintenance'
  | 'cook'

export interface StaffAccount {
  id: string
  fullName: string
  email: string
  phone: string | null
  gender: string | null
  roleKey: StaffRoleKey
  status: 'active' | 'deactivated'
  reactivatedAt: string | null
  deactivationAvailableAt: string | null
  createdAt: string
}

export interface StaffAccountInput {
  fullName: string
  email: string
  phone: string
  gender: string
  roleKey: StaffRoleKey
}

interface StaffResponse {
  staff: StaffAccount
}

interface StaffListResponse {
  staff: StaffAccount[]
}

interface ApiErrorResponse {
  error?: string
}

async function requestAdminApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedFetch(`/api/admin/staff${path}`, init)
  const result = (await response.json()) as T & ApiErrorResponse

  if (!response.ok) {
    throw new Error(result.error ?? 'The staff account request could not be completed.')
  }

  return result
}

export async function listStaffAccounts() {
  const result = await requestAdminApi<StaffListResponse>('')
  return result.staff
}

export async function createStaffAccount(input: StaffAccountInput) {
  const result = await requestAdminApi<StaffResponse>('', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })

  return result.staff
}

export async function updateStaffAccount(id: string, input: StaffAccountInput) {
  const result = await requestAdminApi<StaffResponse>(`/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })

  return result.staff
}

export async function updateStaffStatus(id: string, status: StaffAccount['status']) {
  const result = await requestAdminApi<StaffResponse>(
    `/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    },
  )

  return result.staff
}

export { requestPasswordReset }
