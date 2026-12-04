import { authenticatedFetch } from '../auth/api'

export type AssetStatus = 'in_service' | 'under_maintenance' | 'out_of_service' | 'disposed'

export interface AssetCategory {
  categoryKey: string
  displayName: string
}

export interface AssetReference {
  categories: AssetCategory[]
  rooms: Array<{ id: string; roomCode: string; location: string }>
  residents: Array<{ id: string; fullName: string }>
}

export interface AssetRecord {
  id: string
  assetTag: string
  name: string
  categoryKey: string
  category: string
  categoryOtherDetail: string | null
  serialNumber: string | null
  brand: string | null
  model: string | null
  acquisitionMethod: 'purchased' | 'donated' | 'other'
  acquisitionOtherDetail: string | null
  acquiredOn: string
  valuePhp: string | null
  warrantyUntil: string | null
  roomId: string | null
  roomCode: string | null
  residentId: string | null
  residentName: string | null
  otherLocation: string | null
  condition: 'good' | 'fair' | 'poor'
  status: AssetStatus
  notes: string | null
  createdAt: string
}

export interface AssetInput {
  name: string
  categoryKey: string
  categoryOtherDetail: string | null
  serialNumber: string | null
  brand: string | null
  model: string | null
  acquisitionMethod: 'purchased' | 'donated' | 'other'
  acquisitionOtherDetail: string | null
  acquiredOn: string
  valuePhp: number | null
  warrantyUntil: string | null
  roomId: string | null
  residentId: string | null
  otherLocation: string | null
  condition: 'good' | 'fair' | 'poor'
  notes: string | null
}

async function requestAssetApi<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authenticatedFetch(`/api/mis/assets${path}`, init)
  const result = (await response.json()) as T & { error?: string }
  if (!response.ok) {
    throw new Error(result.error ?? 'The asset request could not be completed.')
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

export async function listAssets(filters: {
  q?: string
  status?: AssetStatus
  category?: string
} = {}) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(filters)) {
    if (value) query.set(key, value)
  }
  return requestAssetApi<{
    assets: AssetRecord[]
    summary: {
      assetsInUse: number
      inService: number
      underMaintenance: number
      outOfService: number
      disposed: number
    }
    categories: Array<{ categoryKey: string; category: string; count: number }>
  }>(`/${query.size ? `?${query.toString()}` : ''}`)
}

export async function listAssetCategories() {
  const result = await requestAssetApi<{ categories: AssetCategory[] }>('/categories')
  return result.categories
}

export async function getAssetReference() {
  return requestAssetApi<AssetReference>('/reference')
}

export async function getAsset(id: string) {
  return requestAssetApi<{
    asset: AssetRecord
    tasks: Array<Record<string, string | null>>
    history: Array<Record<string, string | null>>
  }>(`/${encodeURIComponent(id)}`)
}

export async function createAsset(input: AssetInput) {
  return requestAssetApi<{ asset: Pick<AssetRecord, 'id' | 'assetTag' | 'name' | 'status'> }>(
    '/',
    jsonBody(input),
  )
}

export async function updateAsset(id: string, input: AssetInput) {
  return requestAssetApi<{ asset: Pick<AssetRecord, 'id' | 'assetTag' | 'name' | 'status'> }>(
    `/${encodeURIComponent(id)}`,
    { ...jsonBody(input), method: 'PATCH' },
  )
}

export async function updateAssetStatus(
  id: string,
  status: 'in_service' | 'out_of_service' | 'disposed',
  reason: string,
) {
  return requestAssetApi<{ asset: { id: string; status: AssetStatus } }>(
    `/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status,
        reason,
        confirmDisposal: status === 'disposed',
      }),
    },
  )
}
