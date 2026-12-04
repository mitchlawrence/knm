import { authenticatedFetch } from '../auth/api'

export type SupplyStockState = 'normal' | 'low' | 'out_of_stock'
export type InventoryDepartment =
  | 'kitchen'
  | 'nursing_station'
  | 'housekeeping'
  | 'laundry'
  | 'maintenance'
  | 'other'

export interface SupplyCategory {
  categoryKey: string
  displayName: string
  description: string
  tracksExpiry: boolean
  expiryAlertDays: number | null
  active: boolean
  itemCount?: number
}

export interface MeasurementUnit {
  unitKey: string
  displayName: string
  symbol: string
  measureType: 'weight' | 'volume' | 'count' | 'other'
  measureOtherDetail: string | null
  active: boolean
  itemCount?: number
}

export interface InventoryStaff {
  id: string
  fullName: string
  roleKey: string
}

export interface SupplyItem {
  id: string
  itemCode: string
  name: string
  categoryKey: string
  category: string
  categoryOtherDetail: string | null
  unitKey: string
  unitName: string
  unitSymbol: string
  reorderLevel: string
  description: string
  status: 'active' | 'inactive'
  usableOnHand: string
  nearestExpiry: string | null
  batchCount: number
  stockState: SupplyStockState
}

export interface SupplyBalanceRow {
  id: string
  itemCode: string
  name: string
  categoryKey: string
  category: string
  reorderLevel: string
  unitSymbol: string
  usableOnHand: string
  nearestExpiry: string | null
  batchCount: number
  stockState: SupplyStockState
}

export interface InventoryDeliveryRecord {
  id: string
  deliveryCode: string
  referenceNumber: string | null
  receivedOn: string
  source: 'purchased' | 'donated' | 'other'
  sourceOtherDetail: string | null
  supplierName: string | null
  receivedBy: string
  checkedBy: string
  encodedBy: string
  lineCount: number
  notes: string
}

export interface InventoryConsumptionRecord {
  id: string
  consumptionCode: string
  paperFormNumber: string
  issuedOn: string
  department: InventoryDepartment
  departmentOtherDetail: string | null
  purpose: string
  requestedBy: string
  encodedBy: string
  createdAt: string
  lineCount: number
}

export interface ExpiryBatch {
  batchId: string
  itemId: string
  itemCode: string
  itemName: string
  category: string
  unitSymbol: string
  batchNumber: string | null
  expiresOn: string
  receivedAt: string
  onHand: string
  expiryAlertDays: number
  status: 'expired' | 'expiring_soon' | 'valid'
  lastCheckedAt: string | null
  lastCondition: string | null
  lastCheckedBy: string | null
}

export interface InventoryReference {
  categories: SupplyCategory[]
  units: MeasurementUnit[]
  staff: InventoryStaff[]
}

export interface InventoryItemInput {
  name: string
  categoryKey: string
  categoryOtherDetail: string | null
  unitKey: string
  reorderLevel: number
  description: string
  status: 'active' | 'inactive'
}

export interface DeliveryInput {
  receivedOn: string
  source: 'purchased' | 'donated' | 'other'
  sourceOtherDetail: string | null
  supplierName: string | null
  referenceNumber: string | null
  receivedBy: string
  checkedBy: string
  notes: string
  lines: Array<{
    itemId: string
    quantity: number
    expiresOn: string | null
    batchNumber: string | null
  }>
}

export interface ConsumptionInput {
  paperFormNumber: string
  issuedOn: string
  department: InventoryDepartment
  departmentOtherDetail: string | null
  requestedBy: string
  purpose: string
  lines: Array<{ itemId: string; quantity: number }>
}

export interface GoodsCheckInput {
  batchId: string
  checkedBy: string
  condition: 'good' | 'near_expiry' | 'expired' | 'damaged'
  physicalCount: number
  action: 'no_action' | 'use_first' | 'dispose'
  remarks: string
}

async function requestInventoryApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedFetch(`/api/mis/inventory${path}`, init)
  const result = (await response.json()) as T & { error?: string }
  if (!response.ok) {
    throw new Error(result.error ?? 'The inventory request could not be completed.')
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

export async function getInventoryReference() {
  return requestInventoryApi<InventoryReference>('/reference')
}

export async function getInventoryDashboard() {
  return requestInventoryApi<{
    summary: {
      activeItems: number
      lowStock: number
      outOfStock: number
      expiredBatches: number
      expiringSoon: number
    }
    lowStockItems: SupplyBalanceRow[]
    nearestExpiryItems: SupplyBalanceRow[]
    recentDeliveries: Array<Record<string, string | number | null>>
    recentConsumptions: Array<Record<string, string | number | null>>
    categories: Array<{ categoryKey: string; category: string; itemCount: number }>
  }>('/dashboard')
}

export async function listSupplyItems(filters: {
  category?: string
  stock?: 'low' | 'out_of_stock'
  q?: string
  status?: 'active' | 'inactive' | 'all'
} = {}) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value)
  }
  return requestInventoryApi<{
    items: SupplyItem[]
    categories: Array<SupplyCategory & { itemCount: number }>
  }>(`/items${query.size ? `?${query.toString()}` : ''}`)
}

export async function createSupplyItem(input: InventoryItemInput) {
  return requestInventoryApi<{ item: { id: string; itemCode: string; name: string; status: string } }>(
    '/items',
    jsonBody(input),
  )
}

export async function updateSupplyItem(id: string, input: InventoryItemInput) {
  return requestInventoryApi<{ item: { id: string; itemCode: string; name: string; status: string } }>(
    `/items/${encodeURIComponent(id)}`,
    { ...jsonBody(input), method: 'PATCH' },
  )
}

export async function getSupplyCatalog() {
  return requestInventoryApi<{
    categories: Array<SupplyCategory & { itemCount: number }>
    units: Array<MeasurementUnit & { itemCount: number }>
  }>('/catalog')
}

export async function createSupplyCategory(input: Omit<SupplyCategory, 'categoryKey' | 'itemCount'>) {
  return requestInventoryApi<{ category: Pick<SupplyCategory, 'categoryKey' | 'displayName'> }>(
    '/categories',
    jsonBody(input),
  )
}

export async function updateSupplyCategory(
  key: string,
  input: Omit<SupplyCategory, 'categoryKey' | 'itemCount'>,
) {
  return requestInventoryApi<{ category: Pick<SupplyCategory, 'categoryKey' | 'displayName'> }>(
    `/categories/${encodeURIComponent(key)}`,
    { ...jsonBody(input), method: 'PATCH' },
  )
}

export async function createMeasurementUnit(
  input: Omit<MeasurementUnit, 'unitKey' | 'itemCount'>,
) {
  return requestInventoryApi<{ unit: Pick<MeasurementUnit, 'unitKey' | 'displayName' | 'symbol'> }>(
    '/units',
    jsonBody(input),
  )
}

export async function updateMeasurementUnit(
  key: string,
  input: Omit<MeasurementUnit, 'unitKey' | 'itemCount'>,
) {
  return requestInventoryApi<{ unit: Pick<MeasurementUnit, 'unitKey' | 'displayName' | 'symbol'> }>(
    `/units/${encodeURIComponent(key)}`,
    { ...jsonBody(input), method: 'PATCH' },
  )
}

export async function listInventoryDeliveries() {
  return requestInventoryApi<{ deliveries: InventoryDeliveryRecord[] }>('/deliveries')
}

export async function recordInventoryDelivery(input: DeliveryInput) {
  return requestInventoryApi<{ delivery: { id: string; deliveryCode: string } }>(
    '/deliveries',
    jsonBody(input),
  )
}

export async function listInventoryConsumptions(department?: InventoryDepartment | '') {
  const query = department ? `?department=${encodeURIComponent(department)}` : ''
  return requestInventoryApi<{ consumptions: InventoryConsumptionRecord[] }>(
    `/consumptions${query}`,
  )
}

export async function recordInventoryConsumption(input: ConsumptionInput) {
  return requestInventoryApi<{
    consumption: { id: string; consumptionCode: string; paperFormNumber: string }
  }>('/consumptions', jsonBody(input))
}

export async function listExpiryBatches(
  view: 'needs_attention' | 'expired' | 'expiring_soon' | 'valid' | 'all' = 'needs_attention',
) {
  return requestInventoryApi<{
    batches: ExpiryBatch[]
    checks: Array<Record<string, string | number | null>>
  }>(`/expiry?view=${view}`)
}

export async function recordGoodsCheck(input: GoodsCheckInput) {
  return requestInventoryApi<{ check: { id: string; condition: string; physicalCount: string; action: string } }>(
    '/goods-checks',
    jsonBody(input),
  )
}
