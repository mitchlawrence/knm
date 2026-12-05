import { authenticatedFetch } from '../auth/api'

export type ResidentNameStatus = 'known' | 'assigned' | 'unknown'
export type ResidentSex = 'female' | 'male'
export type ResidentRecordSex = ResidentSex | 'unknown'
export type ResidentCaseType =
  | 'abandoned'
  | 'neglected'
  | 'homeless'
  | 'found_wandering'
  | 'indigent'
  | 'family_referred'
  | 'other'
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
  sex: ResidentRecordSex
  birthDate: string | null
  birthDateEstimated: boolean
  estimatedAge: number | null
  birthplace: string | null
  homeAddress: string | null
  contactNumber: string | null
  emergencyContactName: string | null
  emergencyContactRelationship: string | null
  emergencyContactNumber: string | null
  caseType: ResidentCaseType
  otherCaseTypeDetail: string | null
  careLevel: ResidentCareLevel
  status: 'active' | 'discharged'
  admissionDate: string | null
  dischargedAt: string | null
  dischargeReason: string | null
  roomCode?: string | null
  faceEnrolled?: boolean
  qrIssued?: boolean
  outdoorStatus?: 'out' | 'in' | null
  createdAt: string
  updatedAt: string
}

export interface ResidentInput {
  fullName: string
  nameStatus: ResidentNameStatus
  sex: ResidentSex
  birthDate: string | null
  birthDateEstimated: boolean
  estimatedAge: number | null
  birthplace: string
  homeAddress: string
  contactNumber: string | null
  emergencyContactName: string | null
  emergencyContactRelationship: string | null
  emergencyContactNumber: string | null
  caseType: ResidentCaseType
  otherCaseTypeDetail: string | null
  careLevel: ResidentCareLevel
}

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

export async function getResident(id: string) {
  const result = await requestResidentApi<ResidentResponse>(`/${encodeURIComponent(id)}`)
  return result.resident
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
