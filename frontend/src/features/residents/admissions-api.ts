import { authenticatedFetch } from '../auth/api'

export type AdmissionNameStatus = 'known' | 'assigned' | 'unknown'
export type AdmissionSex = 'female' | 'male'
export type AdmissionRecordSex = AdmissionSex | 'unknown'
export type AdmissionReferralSource =
  | 'family'
  | 'barangay'
  | 'police'
  | 'hospital'
  | 'self'
  | 'other'
export type AdmissionCaseType =
  | 'abandoned'
  | 'neglected'
  | 'homeless'
  | 'found_wandering'
  | 'indigent'
  | 'family_referred'
  | 'other'
export type AdmissionCareLevel =
  | 'independent'
  | 'needs_assistance'
  | 'wheelchair'
  | 'bedridden'
export type AdmissionStatus = 'in_progress' | 'declined' | 'withdrawn' | 'admitted'

export interface AdmissionApplication {
  id: string
  admissionNumber: string
  applicantName: string
  nameStatus: AdmissionNameStatus
  sex: AdmissionRecordSex
  referralSource: AdmissionReferralSource
  referralSourceOtherDetail: string | null
  referredBy: string | null
  referralDate: string
  reason: string
  birthDate: string | null
  birthDateEstimated: boolean
  estimatedAge: number | null
  birthplace: string | null
  homeAddress: string | null
  contactNumber: string | null
  emergencyContactName: string | null
  emergencyContactRelationship: string | null
  emergencyContactNumber: string | null
  caseType: AdmissionCaseType | null
  otherCaseTypeDetail: string | null
  careLevel: AdmissionCareLevel | null
  status: AdmissionStatus
  residentId: string | null
  admittedAt: string | null
  createdAt: string
  updatedAt: string
  closedAt: string | null
  progress?: number
  waitingOn?: string | null
}

export type AdmissionInput = Pick<
  AdmissionApplication,
  | 'applicantName'
  | 'nameStatus'
  | 'sex'
  | 'referralSource'
  | 'referralSourceOtherDetail'
  | 'referredBy'
  | 'referralDate'
  | 'reason'
  | 'birthDate'
  | 'birthDateEstimated'
  | 'estimatedAge'
  | 'birthplace'
  | 'homeAddress'
  | 'contactNumber'
  | 'emergencyContactName'
  | 'emergencyContactRelationship'
  | 'emergencyContactNumber'
  | 'caseType'
  | 'otherCaseTypeDetail'
  | 'careLevel'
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
