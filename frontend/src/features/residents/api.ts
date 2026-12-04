import { authenticatedFetch } from '../auth/api'

export type ResidentNameStatus = 'known' | 'assigned' | 'unknown'
export type ResidentSex = 'female' | 'male' | 'unknown'
export type ResidentCaseType =
  | 'abandoned'
  | 'neglected'
  | 'homeless'
  | 'found_wandering'
  | 'indigent'
  | 'family_referred'
export type ResidentCareLevel =
  | 'independent'
  | 'needs_assistance'
  | 'wheelchair'
  | 'bedridden'

export interface ResidentRecord {
  id: string
  residentNumber: string
  fullName: string
  nameStatus: ResidentNameStatus
  sex: ResidentSex
  birthDate: string | null
  birthDateEstimated: boolean
  caseType: ResidentCaseType
  careLevel: ResidentCareLevel
  createdAt: string
  updatedAt: string
}

export type ResidentInput = Omit<
  ResidentRecord,
  'id' | 'residentNumber' | 'createdAt' | 'updatedAt'
>

interface ResidentResponse {
  resident: ResidentRecord
}

interface ResidentListResponse {
  residents: ResidentRecord[]
}

interface ApiErrorResponse {
  error?: string
}

async function requestResidentApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedFetch(`/api/mis/residents${path}`, init)
  const result = (await response.json()) as T & ApiErrorResponse

  if (!response.ok) {
    throw new Error(result.error ?? 'The resident record request could not be completed.')
  }

  return result
}

export async function listResidents() {
  const result = await requestResidentApi<ResidentListResponse>('')
  return result.residents
}

export async function createResident(input: ResidentInput) {
  const result = await requestResidentApi<ResidentResponse>('', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })

  return result.resident
}

export async function updateResident(id: string, input: ResidentInput) {
  const result = await requestResidentApi<ResidentResponse>(`/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })

  return result.resident
}
