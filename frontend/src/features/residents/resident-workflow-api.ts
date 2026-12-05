import { authenticatedFetch } from '../auth/api'

export interface ResidentRoom {
  id: string
  roomCode: string
  location: string
  capacity: number
  residentSex: 'female' | 'male' | 'any'
  active: boolean
  occupied: number
  reserved: number
  available: number
  notes: string | null
  occupants: RoomOccupant[]
  reservations: RoomReservation[]
}

export interface RoomOccupant {
  id: string
  residentId: string
  residentNumber: string
  fullName: string
  careLevel: string
  assignedAt: string
}

export interface RoomReservation {
  id: string
  admissionId: string
  admissionNumber: string
  applicantName: string
}

export interface RoomResident {
  id: string
  residentNumber: string
  fullName: string
  sex: 'female' | 'male'
  careLevel: string
  roomId: string | null
  roomCode: string | null
}

export interface RoomPastOccupant {
  id: string
  residentId: string
  residentNumber: string
  fullName: string
  careLevel: string
  assignedAt: string
  releasedAt: string
  releaseReason: string | null
}

export interface RoomDetail {
  room: ResidentRoom
  currentOccupants: RoomOccupant[]
  reservations: RoomReservation[]
  pastOccupants: RoomPastOccupant[]
}

export interface AdmissionProgress {
  id: string
  personalInformationComplete: boolean
  caseInformationComplete: boolean
  healthAssessmentComplete: boolean
  roomId: string | null
  roomAssigned: boolean
  faceRegistered: boolean
}

export interface ResidentManagementOverview {
  stats: {
    activeResidents: number
    dischargedResidents: number
    pendingAdmissions: number
    healthAssessmentsDue: number
  }
  careLevelDistribution: Array<{
    careLevel: 'independent' | 'needs_assistance' | 'wheelchair' | 'bedridden'
    residentCount: number
  }>
  recentAdmissions: Array<{
    id: string
    residentNumber: string
    fullName: string
    admittedAt: string | null
    roomCode: string | null
  }>
  roomOccupancy: Array<{
    id: string
    roomCode: string
    location: string
    capacity: number
    available: number
    occupied: number
  }>
  healthDue: Array<{
    id: string
    residentNumber: string
    fullName: string
    lastAssessmentAt: string | null
  }>
}

export interface CaseRecordSummary {
  id: string
  caseNumber: string
  status: 'open' | 'in_progress' | 'completed' | 'closed'
  assignedAt: string
  familyTracingDate: string | null
  completedAt: string | null
  findings: string | null
  admissionId: string | null
  admissionNumber: string | null
  admissionStatus: string | null
  caseType: string | null
  otherCaseTypeDetail: string | null
  residentName: string
  residentId: string | null
  residentNumber: string | null
  assignedTo: string
  assignedWorker: string
  relativeCount: number
  lastActivityAt: string | null
  daysOpen: number
}

export interface CaseAssignee {
  id: string
  fullName: string
}

export interface CaseRelative {
  id: string
  fullName: string
  relationship: string
  contactNumber: string | null
  address: string | null
  contactStatus: 'not_contacted' | 'contacted' | 'unreachable' | 'declined'
  lastContactAt: string | null
  notes: string | null
}

export interface CaseHistoryEntry {
  id: string
  category: ResidentCaseRecord['category']
  categoryOtherDetail: string | null
  details: string
  outcome: string | null
  recordedAt: string
  recordedBy?: string
}

export interface CaseChangeEntry {
  id: string
  summary: string
  changedFields: string[]
  changedAt: string
  changedBy: string
}

export interface CaseRecordDetail extends CaseRecordSummary {
  assignedTo: string
  assignedWorker: string
  livingSituation: string | null
  placeFound: string | null
  circumstances: string | null
  applicantName: string
  nameStatus: string
  sex: 'female' | 'male' | 'unknown'
  birthDate: string | null
  estimatedAge: number | null
  homeAddress: string | null
  residentStatus: 'active' | 'discharged' | null
  roomCode: string | null
  admissionDate: string
  referralSource: string
  referralSourceOtherDetail: string | null
  referredBy: string | null
  referralDate: string
  reason: string
  careLevel: string | null
  residentId: string | null
  residentNumber: string | null
}

export interface HealthRecordSummary {
  id: string
  residentNumber: string
  fullName: string
  status: 'active' | 'discharged'
  lastAssessmentAt: string | null
  bloodPressure: string | null
  allergies: string | null
  currentMedications: string | null
  assessmentDue: boolean
  activePrescriptions: number
}

export interface PendingAdmissionHealthCheck {
  admissionId: string
  admissionNumber: string
  applicantName: string
  referralDate: string
  createdAt: string
  assignedWorker: string
}

export interface HealthRecordsRegister {
  residents: HealthRecordSummary[]
  pendingAdmissionChecks: PendingAdmissionHealthCheck[]
  stats: {
    activeResidents: number
    assessmentsDue: number
    activePrescriptions: number
    residentsWithAllergies: number
  }
}

export interface HealthAssessmentInput {
  bloodPressure: string
  temperatureC: number
  pulseBpm: number
  oxygenSaturation: number
  medicalHistory: string
  allergies: string
  currentMedications: string
  mobilityNotes: string
  assessmentNotes: string
}

export interface HealthAssessment {
  id: string
  assessedAt: string
  bloodPressure: string | null
  temperatureC: number | null
  pulseBpm: number | null
  oxygenSaturation: number | null
  medicalHistory: string
  allergies: string
  currentMedications: string
  mobilityNotes: string
  assessmentNotes: string
}

export interface ResidentCaseRecord {
  id: string
  category: 'intake' | 'investigation' | 'follow_up' | 'discharge' | 'other'
  categoryOtherDetail: string | null
  details: string
  outcome: string | null
  recordedAt: string
}

export interface ResidentRelative {
  id: string
  fullName: string
  relationship: string
  contactNumber: string | null
  address: string | null
  isEmergencyContact: boolean
  notes: string | null
}

export interface OutdoorEvent {
  id: string
  eventType: 'out' | 'in'
  occurredAt: string
  notes: string | null
}

export interface ResidentDocument {
  id: string
  documentType: 'profile_photo' | 'identification' | 'referral' | 'medical' | 'other'
  fileName: string
  contentType: string
  fileSizeBytes: number
  otherDetail: string | null
  uploadedAt: string
  fileAvailable: boolean | null
}

export interface ResidentRoomAssignment {
  id: string
  roomId: string
  roomCode: string
  location: string
  assignedAt: string
  releasedAt: string | null
  notes: string | null
}

export interface ResidentPrescription {
  id: string
  medicationName: string
  dosage: string
  frequency: string
  instructions: string
  startsOn: string
  endsOn: string | null
  createdAt: string
}

export interface ResidentBiometricStatus {
  faceEnrolled: boolean
  faceRegisteredAt: string | null
  faceModelVersion: string | null
  qrIssued: boolean
  qrIssuedAt: string | null
}

export interface ConfirmedIdentity {
  id: string
  residentNumber: string
  fullName: string
  outdoorStatus: 'in' | 'out'
}

export interface IdentificationCandidate {
  residentId: string
  residentNumber: string
  fullName: string
  profilePhotoUrl: string | null
  method: 'face' | 'qr' | 'manual'
}

interface ApiErrorResponse {
  error?: string
  fields?: Record<string, string[] | undefined>
}

const workflowFieldLabels: Record<string, string> = {
  bloodPressure: 'Blood pressure',
  temperatureC: 'Temperature',
  pulseBpm: 'Pulse',
  oxygenSaturation: 'Oxygen saturation',
  medicalHistory: 'Medical history',
  allergies: 'Allergies',
  currentMedications: 'Current medications',
  mobilityNotes: 'Mobility notes',
  assessmentNotes: 'Assessment notes',
}

async function requestWorkflowApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedFetch(`/api/mis${path}`, init)
  const result = (await response.json()) as T & ApiErrorResponse

  if (!response.ok) {
    const fieldsToReview = Object.keys(result.fields ?? {})
      .map(
        (field) =>
          workflowFieldLabels[field] ?? field.replace(/([a-z])([A-Z])/g, '$1 $2'),
      )
      .join(', ')
    const message = result.error ?? 'The resident workflow request could not be completed.'
    throw new Error(fieldsToReview ? `${message} Review: ${fieldsToReview}.` : message)
  }

  return result
}

function jsonRequest(method: 'POST' | 'PUT' | 'PATCH', body: unknown): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }
}

export async function listRooms() {
  const result = await requestWorkflowApi<{ rooms: ResidentRoom[] }>('/rooms')
  return result.rooms
}

export async function getRoom(roomId: string) {
  return requestWorkflowApi<RoomDetail>(`/rooms/${encodeURIComponent(roomId)}`)
}

export async function listRoomResidents() {
  const result = await requestWorkflowApi<{ residents: RoomResident[] }>('/rooms/eligible-residents')
  return result.residents
}

export async function createRoom(input: {
  roomCode: string
  location: string
  capacity: number
  residentSex: ResidentRoom['residentSex']
  active: boolean
  notes: string | null
}) {
  const result = await requestWorkflowApi<{ room: ResidentRoom }>('/rooms', jsonRequest('POST', input))
  return result.room
}

export async function updateRoom(
  roomId: string,
  input: {
    roomCode: string
    location: string
    capacity: number
    residentSex: ResidentRoom['residentSex']
    active: boolean
    notes: string | null
  },
) {
  await requestWorkflowApi<{ updated: boolean }>(
    `/rooms/${encodeURIComponent(roomId)}`,
    jsonRequest('PATCH', input),
  )
}

export type RoomMovementReason =
  | 'placement'
  | 'transfer'
  | 'medical_need'
  | 'room_maintenance'
  | 'other'

export async function assignResidentToRoom(
  residentId: string,
  input: {
    roomId: string
    reason: RoomMovementReason
    reasonOtherDetail: string | null
    effectiveDate: string
  },
) {
  return requestWorkflowApi<{ assignment: { id: string; roomId: string; assignedAt: string } }>(
    `/residents/${encodeURIComponent(residentId)}/room-assignment`,
    jsonRequest('PUT', input),
  )
}

export async function getResidentManagementOverview() {
  return requestWorkflowApi<ResidentManagementOverview>('/resident-management/overview')
}

export async function getHealthRecords() {
  return requestWorkflowApi<HealthRecordsRegister>('/health-records')
}

export async function getAdmissionProgress(admissionId: string) {
  const result = await requestWorkflowApi<{ progress: AdmissionProgress }>(
    `/admissions/${encodeURIComponent(admissionId)}/progress`,
  )
  return result.progress
}

export async function listCaseRecords() {
  const result = await requestWorkflowApi<{ cases: CaseRecordSummary[] }>('/case-records')
  return result.cases
}

export async function listCaseAssignees() {
  const result = await requestWorkflowApi<{ assignees: CaseAssignee[] }>('/case-records/assignees')
  return result.assignees
}

export async function getCaseRecord(caseId: string) {
  return requestWorkflowApi<{
    caseRecord: CaseRecordDetail
    relatives: CaseRelative[]
    history: CaseHistoryEntry[]
    changes: CaseChangeEntry[]
  }>(`/case-records/${encodeURIComponent(caseId)}`)
}

export async function updateCaseRecord(
  caseId: string,
  input: {
    status?: CaseRecordSummary['status']
    assignedTo?: string
    caseType?: NonNullable<CaseRecordSummary['caseType']>
    otherCaseTypeDetail?: string | null
    familyTracingDate?: string | null
    livingSituation?: string | null
    placeFound?: string | null
    circumstances?: string | null
    findings?: string | null
  },
) {
  return requestWorkflowApi<{ caseRecord: Partial<CaseRecordDetail> }>(
    `/case-records/${encodeURIComponent(caseId)}`,
    jsonRequest('PATCH', input),
  )
}

export async function addCaseRelative(
  caseId: string,
  input: Omit<CaseRelative, 'id' | 'lastContactAt'> & { lastContactDate: string | null },
) {
  const result = await requestWorkflowApi<{ relative: CaseRelative }>(
    `/case-records/${encodeURIComponent(caseId)}/relatives`,
    jsonRequest('POST', input),
  )
  return result.relative
}

export async function updateCaseRelativeContact(
  caseId: string,
  relativeId: string,
  input: { contactStatus: CaseRelative['contactStatus']; lastContactDate: string | null },
) {
  const result = await requestWorkflowApi<{ relative: Pick<CaseRelative, 'id' | 'contactStatus' | 'lastContactAt'> }>(
    `/case-records/${encodeURIComponent(caseId)}/relatives/${encodeURIComponent(relativeId)}`,
    jsonRequest('PATCH', input),
  )
  return result.relative
}

export async function addCaseHistoryEntry(
  caseId: string,
  input: Pick<ResidentCaseRecord, 'category' | 'categoryOtherDetail' | 'details' | 'outcome'>,
) {
  const result = await requestWorkflowApi<{ historyEntry: CaseHistoryEntry }>(
    `/case-records/${encodeURIComponent(caseId)}/history`,
    jsonRequest('POST', input),
  )
  return result.historyEntry
}

export async function setRoomActive(roomId: string, active: boolean) {
  return requestWorkflowApi<{ active: boolean }>(
    `/rooms/${encodeURIComponent(roomId)}/status`,
    jsonRequest('PATCH', { active }),
  )
}

export async function assignAdmissionRoom(admissionId: string, roomId: string) {
  return requestWorkflowApi<{ assignment: { id: string; roomId: string; assignedAt: string } }>(
    `/admissions/${encodeURIComponent(admissionId)}/room`,
    jsonRequest('PUT', { roomId }),
  )
}

export async function getResidentRoomHistory(residentId: string) {
  const result = await requestWorkflowApi<{ assignments: ResidentRoomAssignment[] }>(
    `/residents/${encodeURIComponent(residentId)}/room-history`,
  )
  return result.assignments
}

export async function assignResidentRoom(residentId: string, roomId: string) {
  return requestWorkflowApi<{ assignment: { id: string; roomId: string; assignedAt: string } }>(
    `/residents/${encodeURIComponent(residentId)}/room-assignment`,
    jsonRequest('PUT', { roomId }),
  )
}

export async function saveAdmissionHealth(
  admissionId: string,
  input: HealthAssessmentInput,
) {
  return requestWorkflowApi<{ assessment: { id: string; assessedAt: string } }>(
    `/admissions/${encodeURIComponent(admissionId)}/health`,
    jsonRequest('PUT', input),
  )
}

export async function getAdmissionHealth(admissionId: string) {
  const result = await requestWorkflowApi<{ assessment: HealthAssessment | null }>(
    `/admissions/${encodeURIComponent(admissionId)}/health`,
  )
  return result.assessment
}

export async function completeAdmission(admissionId: string) {
  return requestWorkflowApi<{
    resident: { id: string; residentNumber: string; qrPayload: string }
  }>(`/admissions/${encodeURIComponent(admissionId)}/complete`, jsonRequest('POST', {}))
}

export async function getResidentCaseRecords(residentId: string) {
  const result = await requestWorkflowApi<{ caseRecords: ResidentCaseRecord[] }>(
    `/residents/${encodeURIComponent(residentId)}/case-records`,
  )
  return result.caseRecords
}

export async function createResidentCaseRecord(
  residentId: string,
  input: Pick<ResidentCaseRecord, 'category' | 'categoryOtherDetail' | 'details' | 'outcome'>,
) {
  const result = await requestWorkflowApi<{ caseRecord: ResidentCaseRecord }>(
    `/residents/${encodeURIComponent(residentId)}/case-records`,
    jsonRequest('POST', input),
  )
  return result.caseRecord
}

export async function getResidentRelatives(residentId: string) {
  const result = await requestWorkflowApi<{ relatives: ResidentRelative[] }>(
    `/residents/${encodeURIComponent(residentId)}/relatives`,
  )
  return result.relatives
}

export async function createResidentRelative(
  residentId: string,
  input: Omit<ResidentRelative, 'id'>,
) {
  const result = await requestWorkflowApi<{ relative: ResidentRelative }>(
    `/residents/${encodeURIComponent(residentId)}/relatives`,
    jsonRequest('POST', input),
  )
  return result.relative
}

export async function getResidentHealthAssessments(residentId: string) {
  const result = await requestWorkflowApi<{ assessments: HealthAssessment[] }>(
    `/residents/${encodeURIComponent(residentId)}/health-assessments`,
  )
  return result.assessments
}

export async function createResidentHealthAssessment(
  residentId: string,
  input: HealthAssessmentInput,
) {
  const result = await requestWorkflowApi<{ assessment: Pick<HealthAssessment, 'id' | 'assessedAt'> }>(
    `/residents/${encodeURIComponent(residentId)}/health-assessments`,
    jsonRequest('POST', input),
  )
  return result.assessment
}

export async function getResidentPrescriptions(residentId: string) {
  const result = await requestWorkflowApi<{ prescriptions: ResidentPrescription[] }>(
    `/residents/${encodeURIComponent(residentId)}/prescriptions`,
  )
  return result.prescriptions
}

export async function createResidentPrescription(
  residentId: string,
  input: Omit<ResidentPrescription, 'id' | 'createdAt'>,
) {
  const result = await requestWorkflowApi<{ prescription: ResidentPrescription }>(
    `/residents/${encodeURIComponent(residentId)}/prescriptions`,
    jsonRequest('POST', input),
  )
  return result.prescription
}

export async function dischargeResident(residentId: string, reason: string) {
  return requestWorkflowApi<{ status: 'discharged' }>(
    `/residents/${encodeURIComponent(residentId)}/discharge`,
    jsonRequest('POST', { reason }),
  )
}

export async function getResidentOutdoorHistory(residentId: string) {
  const result = await requestWorkflowApi<{ events: OutdoorEvent[] }>(
    `/residents/${encodeURIComponent(residentId)}/outdoor-history`,
  )
  return result.events
}

export async function recordResidentOutdoorEvent(
  residentId: string,
  input: Pick<OutdoorEvent, 'eventType' | 'notes'>,
) {
  const result = await requestWorkflowApi<{ event: OutdoorEvent }>(
    `/residents/${encodeURIComponent(residentId)}/outdoor-history`,
    jsonRequest('POST', input),
  )
  return result.event
}

export async function getResidentDocuments(residentId: string) {
  const result = await requestWorkflowApi<{ documents: ResidentDocument[] }>(
    `/residents/${encodeURIComponent(residentId)}/documents`,
  )
  return result.documents
}

export async function uploadResidentDocument(
  residentId: string,
  input: { file: File; documentType: ResidentDocument['documentType']; otherDetail: string | null },
) {
  const body = new FormData()
  body.set('file', input.file)
  body.set('documentType', input.documentType)

  if (input.otherDetail) {
    body.set('otherDetail', input.otherDetail)
  }

  const result = await requestWorkflowApi<{ document: ResidentDocument }>(
    `/residents/${encodeURIComponent(residentId)}/documents`,
    { method: 'POST', body },
  )
  return result.document
}

export async function uploadAdmissionDocument(
  admissionId: string,
  input: { file: File; documentType: ResidentDocument['documentType']; otherDetail: string | null },
) {
  const body = new FormData()
  body.set('file', input.file)
  body.set('documentType', input.documentType)

  if (input.otherDetail) {
    body.set('otherDetail', input.otherDetail)
  }

  const result = await requestWorkflowApi<{ document: ResidentDocument }>(
    `/admissions/${encodeURIComponent(admissionId)}/documents`,
    { method: 'POST', body },
  )
  return result.document
}

export async function getResidentDocumentDownloadUrl(documentId: string, inline = false) {
  const result = await requestWorkflowApi<{ url: string; expiresAt: number }>(
    `/documents/${encodeURIComponent(documentId)}/download?disposition=${inline ? 'inline' : 'attachment'}`,
  )
  return result.url
}

export async function enrollAdmissionFace(
  admissionId: string,
  descriptor: number[],
  modelVersion: string,
) {
  return requestWorkflowApi<{ enrollment: { id: string; registeredAt: string } }>(
    `/admissions/${encodeURIComponent(admissionId)}/face-enrollment`,
    jsonRequest('POST', { descriptor, modelVersion, consent: true }),
  )
}

export async function enrollResidentFace(
  residentId: string,
  descriptor: number[],
  modelVersion: string,
) {
  return requestWorkflowApi<{ enrollment: { id: string; registeredAt: string } }>(
    `/residents/${encodeURIComponent(residentId)}/face-enrollment`,
    jsonRequest('POST', { descriptor, modelVersion, consent: true }),
  )
}

export async function identifyByFace(sessionId: string, descriptor: number[]) {
  return requestWorkflowApi<{
    candidate: IdentificationCandidate & { method: 'face'; distance: number }
    caregiverConfirmationRequired: true
  }>('/identification/face', jsonRequest('POST', { sessionId, descriptor }))
}

export async function identifyByQr(sessionId: string, payload: string) {
  return requestWorkflowApi<{
    candidate: IdentificationCandidate & { method: 'qr' }
    caregiverConfirmationRequired: true
  }>('/identification/qr', jsonRequest('POST', { sessionId, payload }))
}

export async function searchResidentsManually(sessionId: string, query: string) {
  return requestWorkflowApi<{
    candidates: Array<IdentificationCandidate & { method: 'manual' }>
    faceFailures: number
    qrFailures: number
  }>('/identification/manual-search', jsonRequest('POST', { sessionId, query }))
}

export async function rejectResidentIdentity(
  sessionId: string,
  method: IdentificationCandidate['method'],
  residentId: string,
) {
  return requestWorkflowApi<{ faceFailures: number; qrFailures: number }>(
    '/identification/reject',
    jsonRequest('POST', { sessionId, method, residentId }),
  )
}

export async function confirmResidentIdentity(
  sessionId: string,
  method: 'face' | 'qr' | 'manual',
  residentId: string,
) {
  const result = await requestWorkflowApi<{ resident: ConfirmedIdentity }>(
    '/identification/confirm',
    jsonRequest('POST', { sessionId, method, residentId }),
  )
  return result.resident
}

type OutdoorMovementInput =
  | {
      sessionId: string
      residentId: string
      method: IdentificationCandidate['method']
      eventType: 'out'
      purposeKey:
        | 'church_activity'
        | 'medical_checkup'
        | 'recreational_outing'
        | 'family_visit'
        | 'errand'
        | 'other'
      purposeOtherDetail: string | null
      destination: string
      expectedReturnAt: string
      notes: string | null
    }
  | {
      sessionId: string
      residentId: string
      method: IdentificationCandidate['method']
      eventType: 'in'
    }

export async function recordOutdoorMovement(input: OutdoorMovementInput) {
  const result = await requestWorkflowApi<{ event: OutdoorEvent }>(
    '/identification/movement',
    jsonRequest('POST', input),
  )
  return result.event
}

export async function issueResidentQrCredential(residentId: string) {
  return requestWorkflowApi<{ qrPayload: string; notice: string }>(
    `/residents/${encodeURIComponent(residentId)}/qr-credential`,
    jsonRequest('POST', {}),
  )
}

export async function getResidentBiometricStatus(residentId: string) {
  const result = await requestWorkflowApi<{ biometrics: ResidentBiometricStatus }>(
    `/residents/${encodeURIComponent(residentId)}/biometric-status`,
  )
  return result.biometrics
}

export async function getIdentificationFailureCounts(sessionId: string) {
  return requestWorkflowApi<{
    faceFailures: number
    qrFailures: number
    manualSearchAvailable: boolean
  }>(`/identification/failure-counts?sessionId=${encodeURIComponent(sessionId)}`)
}

export async function recordIdentificationFailure(sessionId: string, method: 'face' | 'qr') {
  return requestWorkflowApi<{
    faceFailures: number
    qrFailures: number
    manualSearchAvailable: boolean
  }>('/identification/failure', jsonRequest('POST', { sessionId, method }))
}
