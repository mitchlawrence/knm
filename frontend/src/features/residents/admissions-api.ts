import { authenticatedFetch } from '../auth/api'

export type AdmissionNameStatus = 'known' | 'assigned' | 'unknown'
export type AdmissionSex = 'female' | 'male' | 'unknown'
export type AdmissionReferralSource =
  | 'family'
  | 'barangay'
  | 'police'
  | 'hospital'
  | 'self'
  | 'other'
export type AdmissionStatus = 'in_progress' | 'declined' | 'withdrawn'

export interface AdmissionApplication {
  id: string
  admissionNumber: string
  applicantName: string
  nameStatus: AdmissionNameStatus
  sex: AdmissionSex
  referralSource: AdmissionReferralSource
  referredBy: string | null
  referralDate: string
  reason: string
  status: AdmissionStatus
  createdAt: string
  updatedAt: string
  closedAt: string | null
}

export type AdmissionInput = Pick<
  AdmissionApplication,
  | 'applicantName'
  | 'nameStatus'
  | 'sex'
  | 'referralSource'
  | 'referredBy'
  | 'referralDate'
  | 'reason'
>

interface AdmissionResponse {
  admission: AdmissionApplication
}

interface AdmissionListResponse {
  admissions: AdmissionApplication[]
}

interface ApiErrorResponse {
  error?: string
}

async function requestAdmissionApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedFetch(`/api/mis/admissions${path}`, init)
  const result = (await response.json()) as T & ApiErrorResponse

  if (!response.ok) {
    throw new Error(result.error ?? 'The admission application request could not be completed.')
  }

  return result
}

export async function listAdmissions() {
  const result = await requestAdmissionApi<AdmissionListResponse>('')
  return result.admissions
}

export async function createAdmission(input: AdmissionInput) {
  const result = await requestAdmissionApi<AdmissionResponse>('', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })

  return result.admission
}

export async function updateAdmission(id: string, input: AdmissionInput) {
  const result = await requestAdmissionApi<AdmissionResponse>(`/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })

  return result.admission
}

export async function closeAdmission(
  id: string,
  status: Extract<AdmissionStatus, 'declined' | 'withdrawn'>,
) {
  const result = await requestAdmissionApi<AdmissionResponse>(
    `/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    },
  )

  return result.admission
}
