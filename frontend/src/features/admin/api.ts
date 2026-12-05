import { authenticatedFetch, requestPasswordReset } from '../auth/api'

export type StaffRoleKey = string

export interface StaffAccount {
  id: string
  fullName: string
  email: string
  phone: string | null
  gender: string | null
  roleKey: StaffRoleKey
  staffNumber: string
  lastSignInAt: string | null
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

export interface StaffRolePermission {
  key: string
  moduleKey: string
  label: string
  allowed: boolean
}

export interface StaffRole {
  roleKey: StaffRoleKey
  displayName: string
  description: string
  isSystem: boolean
  permissions: StaffRolePermission[]
}

interface StaffResponse {
  staff: StaffAccount
}

interface StaffListResponse {
  staff: StaffAccount[]
}

interface StaffRolesResponse {
  roles: StaffRole[]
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

export async function listStaffRoles() {
  const result = await requestAdminApi<StaffRolesResponse>('/roles')
  return result.roles
}

export async function createStaffRole(input: {
  displayName: string
  description: string
  permissionKeys: string[]
}) {
  return requestAdminApi<{ roleKey: string; displayName: string }>('/roles', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })
}

export async function updateStaffRolePermissions(roleKey: string, permissionKeys: string[]) {
  return requestAdminApi<{ roleKey: string; permissionKeys: string[] }>(
    `/roles/${encodeURIComponent(roleKey)}/permissions`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permissionKeys }),
    },
  )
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
