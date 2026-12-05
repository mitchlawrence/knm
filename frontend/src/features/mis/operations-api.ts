import { authenticatedFetch } from '../auth/api'

interface ApiError {
  error?: string
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedFetch(`/api/mis/${path}`, init)
  const contentType = response.headers.get('content-type') ?? ''

  if (!contentType.includes('application/json')) {
    const message = (await response.text()).trim()
    throw new Error(message || 'The server returned an unexpected response.')
  }

  const result = (await response.json()) as T & ApiError

  if (!response.ok) {
    throw new Error(result.error ?? 'The request could not be completed.')
  }

  return result
}

async function download(path: string, filename: string) {
  const response = await authenticatedFetch(`/api/mis/${path}`)

  if (!response.ok) {
    const contentType = response.headers.get('content-type') ?? ''

    if (contentType.includes('application/json')) {
      const result = (await response.json()) as ApiError
      throw new Error(result.error ?? 'The file could not be downloaded.')
    }

    throw new Error((await response.text()).trim() || 'The file could not be downloaded.')
  }

  const blob = await response.blob()
  if (blob.size === 0) {
    throw new Error('The server returned an empty file.')
  }

  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  anchor.style.position = 'fixed'
  anchor.style.left = '-10000px'
  anchor.style.top = '0'
  anchor.setAttribute('aria-hidden', 'true')
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export interface DonationRecord {
  id: string
  donationNumber: string
  donorId: string | null
  donorName: string
  donationType: string
  receivedAt: string
  amountPhp: string | null
  description: string
  referenceNumber: string | null
  status: 'received' | 'void'
  createdByName: string
  items: Array<{
    description: string
    quantity: number
    unitLabel: string
    estimatedValuePhp: number | null
  }>
  giftCheck: {
    id: string
    checkNumber: string | null
    issuingBank: string | null
    expiresOn: string | null
    status: 'available' | 'redeemed' | 'void'
    redeemedAt: string | null
  } | null
}

export interface DonorRecord {
  id: string
  donorNumber: string
  displayName: string
  donorType: 'individual' | 'organization' | 'anonymous'
  email: string | null
  phone: string | null
  address: string | null
  notes: string | null
  status: 'active' | 'deactivated'
  createdAt: string
}

export interface GiftCheckRecord {
  id: string
  donationNumber: string
  donorName: string
  receivedAt: string
  amountPhp: string
  checkNumber: string | null
  issuingBank: string | null
  expiresOn: string | null
  status: 'available' | 'redeemed' | 'void'
  redeemedAt: string | null
  notes: string | null
}

export interface IncomeRecord {
  id: string
  incomeNumber: string
  categoryKey: string
  categoryLabel: string
  receivedOn: string
  amountPhp: string
  sourceName: string | null
  description: string
  status: 'received' | 'void'
}

export interface OutdoorMovement {
  id: string
  visitNumber: string
  residentNumber: string
  residentName: string
  purposeKey: string
  purposeOtherDetail: string | null
  destination: string | null
  accompanyingStaff: string
  direction: 'in' | 'out'
  identificationMethod: 'face' | 'qr' | 'manual'
  confidencePercent: string | number | null
  occurredAt: string
  recordedBy: string
}

export interface SystemSetting {
  settingKey: string
  displayName: string
  description: string
  numericValue: number
  minimumValue: number
  maximumValue: number
  updatedAt: string
}

export interface ReferenceValue {
  listKey: string
  valueKey: string
  label: string
  description: string | null
  active: boolean
  fixed: boolean
  updatedAt: string
}

export interface DatabaseBackup {
  id: string
  filename: string
  sizeBytes: string
  sha256: string
  createdAt: string
  expiresAt: string
}

export async function getDonationSummary() {
  return request<{
    totals: {
      donationCount: string
      donationTotal: string
      monthCount: string
      monthTotal: string
    }
    monthly: Array<{ month: string; donationsPhp: string; otherIncomePhp: string }>
    byType: Array<{ donationType: string; count: string; amountPhp: string }>
  }>('donations/summary')
}

export async function listDonations(filters: Record<string, string> = {}) {
  const query = new URLSearchParams(filters)
  return request<{ donations: DonationRecord[] }>(`donations?${query}`).then((result) => result.donations)
}

export async function listDonors(search = '', status = '') {
  const query = new URLSearchParams({ search, status })
  return request<{ donors: DonorRecord[] }>(`donations/donors?${query}`).then((result) => result.donors)
}

export async function listGiftChecks() {
  return request<{ giftChecks: GiftCheckRecord[] }>('donations/gift-checks').then(
    (result) => result.giftChecks,
  )
}

export async function listIncome(filters: Record<string, string> = {}) {
  const query = new URLSearchParams(filters)
  return request<{ income: IncomeRecord[] }>(`donations/income?${query}`).then((result) => result.income)
}

export async function listDonationReferences() {
  return request<{ references: Array<{ listKey: string; valueKey: string; label: string }> }>(
    'donations/references',
  ).then((result) => result.references)
}

export async function createDonor(input: Record<string, unknown>) {
  return request<{ donor: DonorRecord }>('donations/donors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }).then((result) => result.donor)
}

export async function updateDonorStatus(id: string, status: DonorRecord['status']) {
  return request<{ donor: DonorRecord }>(
    `donations/donors/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    },
  ).then((result) => result.donor)
}

export async function createDonation(input: Record<string, unknown>) {
  return request<{ donation: DonationRecord }>('donations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }).then((result) => result.donation)
}

export async function voidDonation(id: string, reason: string) {
  return request<{ donation: { id: string; status: string } }>(
    `donations/${encodeURIComponent(id)}/void`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    },
  )
}

export async function redeemGiftCheck(id: string) {
  return request<{ giftCheck: { id: string; status: string } }>(
    `donations/gift-checks/${encodeURIComponent(id)}/redeem`,
    { method: 'PATCH' },
  )
}

export async function createIncome(input: Record<string, unknown>) {
  return request<{ income: IncomeRecord }>('donations/income', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }).then((result) => result.income)
}

export async function voidIncome(id: string, reason: string) {
  return request<{ income: { id: string; status: string } }>(
    `donations/income/${encodeURIComponent(id)}/void`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    },
  )
}

export async function getOutdoorStatus() {
  return request<{
    outside: Array<{
      id: string
      visitNumber: string
      residentNumber: string
      residentName: string
      purposeKey: string
      purposeOtherDetail: string | null
      destination: string | null
      accompanyingStaff: string
      checkedOutAt: string
      expectedReturnAt: string
      status: string
      overdue: boolean
    }>
    recentMovements: OutdoorMovement[]
    overdueGracePeriodMinutes: number
  }>('outdoor/status')
}

export async function listOutdoorMovements(filters: Record<string, string> = {}) {
  const query = new URLSearchParams(filters)
  return request<{ movements: OutdoorMovement[] }>(`outdoor/movements?${query}`).then(
    (result) => result.movements,
  )
}

export async function getOutdoorPerformance(filters: Record<string, string> = {}) {
  const query = new URLSearchParams(filters)
  return request<{
    methods: Array<{
      method: string
      attempts: string
      successful: string
      failed: string
      successRatePercent: string
    }>
    daily: Array<{
      date: string
      method: string
      attempts: string
      successful: string
      failed: string
    }>
    period: { from: string | null; to: string | null }
  }>(`outdoor/performance?${query}`)
}

export async function getDatabaseSettings() {
  return request<{ settings: SystemSetting[] }>('database/settings').then((result) => result.settings)
}

export async function updateDatabaseSettings(settings: Array<{ settingKey: string; numericValue: number }>) {
  return request<{ settings: SystemSetting[] }>('database/settings', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ settings }),
  }).then((result) => result.settings)
}

export async function getReferenceValues() {
  return request<{ references: ReferenceValue[] }>('database/references').then(
    (result) => result.references,
  )
}

export async function createReferenceValue(listKey: string, input: Record<string, unknown>) {
  return request<{ reference: ReferenceValue }>(`database/references/${encodeURIComponent(listKey)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  }).then((result) => result.reference)
}

export async function updateReferenceValue(
  listKey: string,
  valueKey: string,
  input: Record<string, unknown>,
) {
  return request<{ reference: ReferenceValue }>(
    `database/references/${encodeURIComponent(listKey)}/${encodeURIComponent(valueKey)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  ).then((result) => result.reference)
}

export async function listDatabaseBackups() {
  return request<{ backups: DatabaseBackup[] }>('database/backups').then((result) => result.backups)
}

export async function createDatabaseBackup() {
  return request<{ backup: DatabaseBackup }>('database/backups', { method: 'POST' }).then(
    (result) => result.backup,
  )
}

export async function downloadDatabaseBackup(id: string, filename: string) {
  await download(`database/backups/${encodeURIComponent(id)}/download`, filename)
}

export async function restoreDatabaseBackup(id: string, confirmation: string) {
  return request<{ message: string; safetyBackupId: string }>(
    `database/backups/${encodeURIComponent(id)}/restore`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmation }),
    },
  )
}

export async function getActivityLogs(filters: Record<string, string> = {}) {
  const query = new URLSearchParams(filters)
  return request<{
    logs: Array<{
      id: string
      createdAt: string
      staffName: string
      staffRole: string
      moduleKey: string
      actionKey: string
      description: string
    }>
    page: number
    pageSize: number
    total: number
  }>(`activity?${query}`)
}

export async function getReport(reportKey: string, filters: Record<string, string> = {}) {
  const query = new URLSearchParams(filters)
  return request<{
    reportKey: string
    title: string
    columns: Array<{ key: string; label: string }>
    rows: Array<Record<string, unknown>>
    period: { from: string | null; to: string | null }
  }>(`reports/${encodeURIComponent(reportKey)}?${query}`)
}

export async function downloadReport(reportKey: string, filters: Record<string, string> = {}) {
  const query = new URLSearchParams(filters)
  await download(
    `reports/${encodeURIComponent(reportKey)}/export?${query}`,
    `knm-${reportKey}-report.csv`,
  )
}

export async function downloadActivityLogs(filters: Record<string, string> = {}) {
  const query = new URLSearchParams(filters)
  await download(`activity/export?${query}`, 'knm-activity-logs.csv')
}
