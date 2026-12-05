import {
  ArrowLeft,
  ArrowRightLeft,
  BedDouble,
  DoorClosed,
  LoaderCircle,
  Pencil,
  Plus,
  UserRound,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { getStaffPermissions, restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../../mis/components/mis-layout'
import MisPageLoading from '../../mis/components/mis-page-loading'
import {
  assignResidentToRoom,
  createRoom,
  getRoom,
  listRoomResidents,
  listRooms,
  updateRoom,
  type ResidentRoom,
  type RoomDetail,
  type RoomMovementReason,
  type RoomResident,
} from '../resident-workflow-api'

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'
type RoomFilter = 'all' | 'female' | 'male' | 'any'
type RoomDialog = 'create' | 'edit' | 'assign' | null

const roomFilters: Array<{ value: RoomFilter; label: string }> = [
  { value: 'all', label: 'All rooms' },
  { value: 'female', label: 'Female wards' },
  { value: 'male', label: 'Male wards' },
  { value: 'any', label: 'Infirmary' },
]

const movementReasons: Array<{ value: RoomMovementReason; label: string }> = [
  { value: 'placement', label: 'Placement' },
  { value: 'transfer', label: 'Transfer' },
  { value: 'medical_need', label: 'Medical need' },
  { value: 'room_maintenance', label: 'Room maintenance' },
  { value: 'other', label: 'Other' },
]

function getRoomIdFromPath() {
  const rawId = window.location.pathname.split('/')[3] ?? ''

  try {
    return decodeURIComponent(rawId)
  } catch {
    return ''
  }
}

function roomName(roomCode: string) {
  const roomNumber = /^R-(\d+)$/i.exec(roomCode)?.[1]
  return roomNumber ? `Room ${Number(roomNumber)}` : roomCode
}

function roomNumberValue(roomCode: string) {
  const roomNumber = /^R-(\d+)$/i.exec(roomCode)?.[1]
  return roomNumber ?? roomCode.replace(/^Room\s*/i, '')
}

function roomCodeValue(roomNumber: string) {
  const number = Number(roomNumber)
  return Number.isInteger(number) && number > 0
    ? `R-${String(number).padStart(3, '0')}`
    : roomNumber.trim()
}

function wardLabel(residentSex: ResidentRoom['residentSex']) {
  if (residentSex === 'any') return 'Infirmary'
  return residentSex === 'female' ? 'Female ward' : 'Male ward'
}

function careLevelLabel(careLevel: string) {
  return careLevel
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

function initials(fullName: string) {
  return fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}

function formatDate(value: string) {
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function localToday() {
  return new Date().toISOString().slice(0, 10)
}

function isResidentSex(value: FormDataEntryValue | null): value is ResidentRoom['residentSex'] {
  return value === 'female' || value === 'male' || value === 'any'
}

function RoomFormDialog({
  room,
  busy,
  onClose,
  onSubmit,
}: {
  room?: ResidentRoom
  busy: boolean
  onClose: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/40 p-4">
      <section
        aria-labelledby="room-dialog-title"
        aria-modal="true"
        className="my-auto w-full max-w-xl rounded-xl border border-rose-100 bg-white shadow-xl"
        role="dialog"
      >
        <header className="flex items-center justify-between border-b border-rose-100 px-5 py-4">
          <h2 className="text-lg font-bold text-ink" id="room-dialog-title">
            {room ? `Edit ${roomName(room.roomCode)}` : 'Add room'}
          </h2>
          <button
            aria-label="Close room form"
            className="rounded-md p-1 text-stone-500 hover:bg-stone-100"
            onClick={onClose}
            type="button"
          >
            <X size={18} />
          </button>
        </header>
        <form className="space-y-4 p-5" onSubmit={onSubmit}>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-1.5 text-xs font-semibold text-stone-700">
              Room number <span className="text-red-700">*</span>
              <input
                autoFocus
                className="min-h-10 rounded-md border border-stone-300 px-3 text-sm"
                defaultValue={room ? roomNumberValue(room.roomCode) : ''}
                max={9999}
                min={1}
                name="roomNumber"
                placeholder="e.g. 9"
                required
                type="number"
              />
            </label>
            <label className="grid gap-1.5 text-xs font-semibold text-stone-700">
              Capacity (places) <span className="text-red-700">*</span>
              <input
                className="min-h-10 rounded-md border border-stone-300 px-3 text-sm"
                defaultValue={room?.capacity ?? 4}
                max={20}
                min={1}
                name="capacity"
                required
                type="number"
              />
            </label>
            <label className="grid gap-1.5 text-xs font-semibold text-stone-700">
              Ward <span className="text-red-700">*</span>
              <select
                className="min-h-10 rounded-md border border-stone-300 bg-white px-3 text-sm"
                defaultValue={room?.residentSex ?? 'female'}
                name="residentSex"
                required
              >
                <option value="female">Female ward</option>
                <option value="male">Male ward</option>
                <option value="any">Infirmary</option>
              </select>
            </label>
            <label className="grid gap-1.5 text-xs font-semibold text-stone-700">
              Status
              <select
                className="min-h-10 rounded-md border border-stone-300 bg-white px-3 text-sm"
                defaultValue={room?.active === false ? 'false' : 'true'}
                name="active"
              >
                <option value="true">Active</option>
                <option value="false">Closed</option>
              </select>
            </label>
            <label className="grid gap-1.5 text-xs font-semibold text-stone-700 sm:col-span-2">
              Location
              <input
                className="min-h-10 rounded-md border border-stone-300 px-3 text-sm"
                defaultValue={room?.location ?? ''}
                maxLength={120}
                name="location"
                placeholder="e.g. Ground floor, east wing"
                required
              />
            </label>
            <label className="grid gap-1.5 text-xs font-semibold text-stone-700 sm:col-span-2">
              Notes
              <textarea
                className="min-h-24 rounded-md border border-stone-300 px-3 py-2 text-sm"
                defaultValue={room?.notes ?? ''}
                maxLength={2000}
                minLength={2}
                name="notes"
                placeholder="Optional room details"
              />
            </label>
          </div>
          <footer className="flex justify-end gap-2 border-t border-rose-100 pt-4">
            <button
              className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold text-stone-700"
              onClick={onClose}
              type="button"
            >
              Cancel
            </button>
            <button
              className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-60"
              disabled={busy}
              type="submit"
            >
              {busy && <LoaderCircle className="animate-spin" size={16} />}
              {room ? 'Save changes' : 'Add room'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  )
}

function AssignmentDialog({
  rooms,
  residents,
  loadingResidents,
  busy,
  initialRoomId,
  onClose,
  onSubmit,
}: {
  rooms: ResidentRoom[]
  residents: RoomResident[]
  loadingResidents: boolean
  busy: boolean
  initialRoomId: string
  onClose: () => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
}) {
  const [selectedResidentId, setSelectedResidentId] = useState('')
  const [selectedRoomId, setSelectedRoomId] = useState(initialRoomId)
  const [reason, setReason] = useState<RoomMovementReason>('placement')
  const selectedResident = residents.find((resident) => resident.id === selectedResidentId)
  const suitableRooms = useMemo(
    () =>
      rooms.filter((room) => {
        if (!room.active || room.available <= 0 || room.id === selectedResident?.roomId) return false
        return !selectedResident || room.residentSex === 'any' || room.residentSex === selectedResident.sex
      }),
    [rooms, selectedResident],
  )

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-black/40 p-4">
      <section
        aria-labelledby="assignment-dialog-title"
        aria-modal="true"
        className="my-auto w-full max-w-lg rounded-xl border border-rose-100 bg-white shadow-xl"
        role="dialog"
      >
        <header className="flex items-center justify-between border-b border-rose-100 px-5 py-4">
          <h2 className="text-lg font-bold text-ink" id="assignment-dialog-title">
            Assign or transfer a resident
          </h2>
          <button
            aria-label="Close assignment form"
            className="rounded-md p-1 text-stone-500 hover:bg-stone-100"
            onClick={onClose}
            type="button"
          >
            <X size={18} />
          </button>
        </header>
        <form className="space-y-4 p-5" onSubmit={onSubmit}>
          {loadingResidents ? (
            <div className="grid min-h-28 place-items-center">
              <LoaderCircle className="animate-spin text-wine-900" />
            </div>
          ) : (
            <>
              <label className="grid gap-1.5 text-xs font-semibold text-stone-700">
                Resident <span className="text-red-700">*</span>
                <select
                  className="min-h-10 rounded-md border border-stone-300 bg-white px-3 text-sm"
                  name="residentId"
                  onChange={(event) => {
                    const resident = residents.find((item) => item.id === event.target.value)
                    setSelectedResidentId(event.target.value)
                    setReason(resident?.roomId ? 'transfer' : 'placement')
                    setSelectedRoomId((currentRoomId) => {
                      const currentRoom = rooms.find((room) => room.id === currentRoomId)
                      if (
                        !currentRoom ||
                        !currentRoom.active ||
                        currentRoom.available <= 0 ||
                        currentRoom.id === resident?.roomId ||
                        (resident && currentRoom.residentSex !== 'any' && currentRoom.residentSex !== resident.sex)
                      ) {
                        return ''
                      }
                      return currentRoomId
                    })
                  }}
                  required
                  value={selectedResidentId}
                >
                  <option value="">Choose a resident</option>
                  {residents.map((resident) => (
                    <option key={resident.id} value={resident.id}>
                      {resident.fullName} · {resident.residentNumber}
                      {resident.roomCode ? ` · ${roomName(resident.roomCode)}` : ' · Not assigned'}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-1.5 text-xs font-semibold text-stone-700">
                Move to <span className="text-red-700">*</span>
                <select
                  className="min-h-10 rounded-md border border-stone-300 bg-white px-3 text-sm"
                  name="roomId"
                  onChange={(event) => setSelectedRoomId(event.target.value)}
                  required
                  value={selectedRoomId}
                >
                  <option value="">Choose a room</option>
                  {suitableRooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {roomName(room.roomCode)} · {room.available} free · {wardLabel(room.residentSex)}
                    </option>
                  ))}
                </select>
                <span className="font-normal text-stone-500">
                  Rooms outside the resident&apos;s ward or without a free place cannot be chosen.
                </span>
                {selectedResident && suitableRooms.length === 0 && (
                  <span className="font-semibold text-red-700">
                    No active room currently has a suitable free place.
                  </span>
                )}
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid gap-1.5 text-xs font-semibold text-stone-700">
                  Reason
                  <select
                    className="min-h-10 rounded-md border border-stone-300 bg-white px-3 text-sm"
                    name="reason"
                    onChange={(event) => setReason(event.target.value as RoomMovementReason)}
                    value={reason}
                  >
                    {movementReasons.map((item) => (
                      <option key={item.value} value={item.value}>
                        {item.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="grid gap-1.5 text-xs font-semibold text-stone-700">
                  Effective date
                  <input
                    className="min-h-10 rounded-md border border-stone-300 px-3 text-sm"
                    defaultValue={localToday()}
                    max={localToday()}
                    min={localToday()}
                    name="effectiveDate"
                    required
                    type="date"
                  />
                </label>
              </div>
              {reason === 'other' && (
                <label className="grid gap-1.5 text-xs font-semibold text-stone-700">
                  Specify the reason <span className="text-red-700">*</span>
                  <input
                    className="min-h-10 rounded-md border border-stone-300 px-3 text-sm"
                    maxLength={160}
                    minLength={2}
                    name="reasonOtherDetail"
                    required
                  />
                </label>
              )}
              <p className="text-xs text-stone-500">
                Room moves take effect today. Future moves are not scheduled here.
              </p>
            </>
          )}
          <footer className="flex justify-end gap-2 border-t border-rose-100 pt-4">
            <button
              className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold text-stone-700"
              onClick={onClose}
              type="button"
            >
              Cancel
            </button>
            <button
              className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-60"
              disabled={busy || loadingResidents || suitableRooms.length === 0}
              type="submit"
            >
              {busy && <LoaderCircle className="animate-spin" size={16} />}
              Save assignment
            </button>
          </footer>
        </form>
      </section>
    </div>
  )
}

export default function RoomManagementPage() {
  const roomId = getRoomIdFromPath()
  const isRoomDetail = Boolean(roomId)
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [permissions, setPermissions] = useState<string[]>([])
  const [rooms, setRooms] = useState<ResidentRoom[]>([])
  const [detail, setDetail] = useState<RoomDetail | null>(null)
  const [filter, setFilter] = useState<RoomFilter>('all')
  const [dialog, setDialog] = useState<RoomDialog>(null)
  const [assignableResidents, setAssignableResidents] = useState<RoomResident[]>([])
  const [assignmentLoading, setAssignmentLoading] = useState(false)
  const [assignmentRoomId, setAssignmentRoomId] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [isSaving, setIsSaving] = useState(false)

  useEffect(() => {
    let active = true

    async function initialize() {
      try {
        const restoredSession = await restoreAuthSession()

        if (!active) return
        if (!restoredSession) {
          window.location.replace('/mis/login')
          return
        }
        if (restoredSession.context !== 'mis') {
          window.location.replace(`/${restoredSession.context}`)
          return
        }
        const grantedPermissions = await getStaffPermissions()
        if (!grantedPermissions.includes('rooms.view')) {
          setPageState('forbidden')
          return
        }

        setSession(restoredSession)
        setPermissions(grantedPermissions)
        const [roomRecords, roomRecord] = await Promise.all([
          listRooms(),
          roomId ? getRoom(roomId) : Promise.resolve(null),
        ])
        if (active) {
          setRooms(roomRecords)
          setDetail(roomRecord)
          setPageState('ready')
        }
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Rooms could not be loaded.')
          setPageState('error')
        }
      }
    }

    void initialize()
    return () => {
      active = false
    }
  }, [roomId])

  const canEditRooms = permissions.includes('rooms.manage')
  const canAssignResidents = permissions.includes('residents.manage')
  const filteredRooms = useMemo(
    () => rooms.filter((room) => filter === 'all' || room.residentSex === filter),
    [filter, rooms],
  )

  async function refreshRoomData() {
    const [roomRecords, roomRecord] = await Promise.all([
      listRooms(),
      roomId ? getRoom(roomId) : Promise.resolve(null),
    ])
    setRooms(roomRecords)
    setDetail(roomRecord)
  }

  async function openAssignmentDialog(initialRoomId = '') {
    setError('')
    setNotice('')
    setAssignmentRoomId(initialRoomId)
    setDialog('assign')
    setAssignmentLoading(true)
    try {
      setAssignableResidents(await listRoomResidents())
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Resident options could not be loaded.')
    } finally {
      setAssignmentLoading(false)
    }
  }

  async function handleRoomSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const residentSex = data.get('residentSex')

    if (!isResidentSex(residentSex)) {
      setError('Choose a valid ward.')
      return
    }

    setError('')
    setNotice('')
    setIsSaving(true)

    const input = {
      roomCode: roomCodeValue(String(data.get('roomNumber') ?? '')),
      location: String(data.get('location') ?? ''),
      capacity: Number(data.get('capacity')),
      residentSex,
      active: data.get('active') === 'true',
      notes: String(data.get('notes') ?? '').trim() || null,
    }

    try {
      if (dialog === 'edit' && detail) {
        await updateRoom(detail.room.id, input)
        setNotice(`${roomName(input.roomCode)} has been updated.`)
      } else {
        const created = await createRoom(input)
        setNotice(`${roomName(created.roomCode)} has been added.`)
      }
      await refreshRoomData()
      setDialog(null)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The room could not be saved.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleAssignmentSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    const residentId = String(data.get('residentId') ?? '')
    const targetRoomId = String(data.get('roomId') ?? '')
    const reasonValue = String(data.get('reason') ?? '')
    const reason = movementReasons.find((item) => item.value === reasonValue)?.value
    const reasonOtherDetail = String(data.get('reasonOtherDetail') ?? '').trim() || null
    const effectiveDate = String(data.get('effectiveDate') ?? '')

    if (!residentId || !targetRoomId || !reason) {
      setError('Choose a resident, room, and valid reason.')
      return
    }

    setError('')
    setNotice('')
    setIsSaving(true)

    try {
      await assignResidentToRoom(residentId, {
        roomId: targetRoomId,
        reason,
        reasonOtherDetail,
        effectiveDate,
      })
      const resident = assignableResidents.find((item) => item.id === residentId)
      const target = rooms.find((item) => item.id === targetRoomId)
      await refreshRoomData()
      setDialog(null)
      setNotice(`${resident?.fullName ?? 'Resident'} has been assigned to ${target ? roomName(target.roomCode) : 'the selected room'}.`)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The room assignment could not be saved.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleSignOut() {
    try {
      await signOut()
      window.location.replace('/mis/login')
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : 'We could not end your session.')
    }
  }

  if (pageState === 'loading') {
    return <MisPageLoading activeItem="rooms" breadcrumbs={['Business Operations', 'Resident Management', 'Rooms']} label="Loading room management" onSignOut={() => void handleSignOut()} session={session} />
  }

  if (pageState !== 'ready' || !session) {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4">
        <section className="max-w-md rounded-xl border border-rose-200 bg-white p-7">
          <h1 className="text-xl font-bold text-wine-950">
            {pageState === 'forbidden' ? 'Room management restricted' : 'Rooms unavailable'}
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            {pageState === 'forbidden' ? 'Your assigned permissions do not include room access.' : error}
          </p>
          <a className="mt-5 inline-block font-semibold text-wine-900" href="/mis">
            Return to dashboard
          </a>
        </section>
      </main>
    )
  }

  const activeRooms = rooms.filter((room) => room.active)
  const totalPlaces = activeRooms.reduce((total, room) => total + room.capacity, 0)
  const totalOccupied = activeRooms.reduce((total, room) => total + room.occupied, 0)
  const totalReserved = activeRooms.reduce((total, room) => total + room.reserved, 0)
  const totalAvailable = activeRooms.reduce((total, room) => total + room.available, 0)
  const closedRooms = rooms.length - activeRooms.length

  return (
    <MisLayout
      activeItem="rooms"
      breadcrumbs={['Business Operations', 'Room Management', ...(detail ? [roomName(detail.room.roomCode)] : [])]}
      onSignOut={() => void handleSignOut()}
      session={session}
    >
      <section className="space-y-5">
        {error && (
          <p aria-live="assertive" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p aria-live="polite" className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-900" role="status">
            {notice}
          </p>
        )}

        {isRoomDetail && !detail ? (
          <section className="rounded-xl border border-rose-100 bg-white p-6">
            <h1 className="text-xl font-bold text-ink">Room not found</h1>
            <p className="mt-2 text-sm text-stone-600">This room record is unavailable.</p>
            <a className="mt-4 inline-flex items-center gap-2 font-semibold text-wine-900" href="/mis/rooms">
              <ArrowLeft size={16} /> Back to room management
            </a>
          </section>
        ) : detail ? (
          <RoomDetailView
            canAssignResidents={canAssignResidents}
            canEditRooms={canEditRooms}
            detail={detail}
            onAssign={(targetRoomId) => void openAssignmentDialog(targetRoomId)}
            onEdit={() => setDialog('edit')}
          />
        ) : (
          <RoomRegister
            canAssignResidents={canAssignResidents}
            canEditRooms={canEditRooms}
            closedRooms={closedRooms}
            filter={filter}
            filteredRooms={filteredRooms}
            rooms={rooms}
            setFilter={setFilter}
            stats={{ totalPlaces, totalOccupied, totalReserved, totalAvailable, activeRoomCount: activeRooms.length }}
            onAddRoom={() => setDialog('create')}
            onAssign={() => void openAssignmentDialog()}
          />
        )}
      </section>

      {dialog === 'create' && canEditRooms && (
        <RoomFormDialog busy={isSaving} onClose={() => setDialog(null)} onSubmit={(event) => void handleRoomSubmit(event)} />
      )}
      {dialog === 'edit' && canEditRooms && detail && (
        <RoomFormDialog
          busy={isSaving}
          onClose={() => setDialog(null)}
          onSubmit={(event) => void handleRoomSubmit(event)}
          room={detail.room}
        />
      )}
      {dialog === 'assign' && canAssignResidents && (
        <AssignmentDialog
          busy={isSaving}
          initialRoomId={assignmentRoomId}
          loadingResidents={assignmentLoading}
          onClose={() => setDialog(null)}
          onSubmit={(event) => void handleAssignmentSubmit(event)}
          residents={assignableResidents}
          rooms={rooms}
        />
      )}
    </MisLayout>
  )
}

function RoomRegister({
  canAssignResidents,
  canEditRooms,
  closedRooms,
  filter,
  filteredRooms,
  rooms,
  setFilter,
  stats,
  onAddRoom,
  onAssign,
}: {
  canAssignResidents: boolean
  canEditRooms: boolean
  closedRooms: number
  filter: RoomFilter
  filteredRooms: ResidentRoom[]
  rooms: ResidentRoom[]
  setFilter: (filter: RoomFilter) => void
  stats: {
    totalPlaces: number
    totalOccupied: number
    totalReserved: number
    totalAvailable: number
    activeRoomCount: number
  }
  onAddRoom: () => void
  onAssign: () => void
}) {
  return (
    <>
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#9b1850]">Business operations</p>
          <h1 className="mt-1 text-2xl font-bold text-ink">Room management</h1>
          <p className="mt-1 text-sm text-stone-600">
            Rooms, occupancy and who stays where. Bedding, cleaning and repairs are handled in Maintenance.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {canEditRooms && (
            <button
              className="inline-flex min-h-10 items-center gap-2 rounded-md border border-rose-200 bg-white px-4 text-sm font-semibold text-wine-900 hover:bg-rose-50"
              onClick={onAddRoom}
              type="button"
            >
              <Plus size={16} /> Add room
            </button>
          )}
          {canAssignResidents && (
            <button
              className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white hover:bg-wine-950"
              onClick={onAssign}
              type="button"
            >
              <ArrowRightLeft size={16} /> Assign or transfer
            </button>
          )}
        </div>
      </header>

      <div className="grid overflow-hidden rounded-lg border border-[#f1dddd] bg-white sm:grid-cols-2 xl:grid-cols-4">
        <RoomStat label="Places in active rooms" value={stats.totalPlaces} detail={`${stats.activeRoomCount} active rooms`} icon={<BedDouble size={16} />} />
        <RoomStat
          label="Occupied"
          value={stats.totalOccupied}
          detail={`${stats.totalPlaces ? Math.round((stats.totalOccupied / stats.totalPlaces) * 100) : 0}% of places`}
          icon={<UserRound size={16} />}
        />
        <RoomStat label="Reserved for applicants" value={stats.totalReserved} detail="Held until admission is completed" icon={<UserRound size={16} />} />
        <RoomStat label="Available" value={stats.totalAvailable} detail={`${closedRooms} ${closedRooms === 1 ? 'room' : 'rooms'} closed`} icon={<DoorClosed size={16} />} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div aria-label="Filter rooms by ward" className="inline-flex flex-wrap rounded-lg bg-rose-100/70 p-1" role="group">
          {roomFilters.map((item) => (
            <button
              aria-pressed={filter === item.value}
              className={`min-h-8 rounded-md px-3 text-xs font-semibold ${filter === item.value ? 'bg-white text-wine-900 shadow-sm' : 'text-stone-600 hover:text-wine-900'}`}
              key={item.value}
              onClick={() => setFilter(item.value)}
              type="button"
            >
              {item.label}
            </button>
          ))}
        </div>
        <div aria-label="Room place legend" className="flex flex-wrap gap-4 text-xs text-stone-600">
          <span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm bg-wine-900" /> Occupied</span>
          <span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm border border-dashed border-[#9b1850]" /> Reserved</span>
          <span className="inline-flex items-center gap-1.5"><i className="h-2.5 w-2.5 rounded-sm border border-stone-400" /> Free</span>
        </div>
      </div>

      {filteredRooms.length === 0 ? (
        <div className="grid min-h-56 place-items-center rounded-lg border border-[#f1dddd] bg-white px-5 text-center">
          <div>
            <BedDouble className="mx-auto text-stone-400" size={28} />
            <h2 className="mt-3 font-semibold text-ink">{rooms.length ? 'No rooms in this ward' : 'No rooms registered'}</h2>
            <p className="mt-1 text-sm text-stone-600">
              {rooms.length ? 'Choose another ward to see its rooms.' : 'Add a room to make it available for resident placement.'}
            </p>
          </div>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {filteredRooms.map((room) => (
            <RoomCard key={room.id} room={room} />
          ))}
        </div>
      )}
    </>
  )
}

function RoomStat({
  label,
  value,
  detail,
  icon,
}: {
  label: string
  value: number
  detail: string
  icon: ReactNode
}) {
  return (
    <div className="border-b border-rose-100 px-4 py-3 last:border-b-0 sm:border-r sm:last:border-r-0 xl:border-b-0">
      <p className="flex items-center gap-2 text-xs text-stone-600">
        <span className="rounded bg-rose-50 p-1 text-[#9b1850]">{icon}</span>
        {label}
      </p>
      <p className="mt-1 text-xl font-bold text-ink">{value}</p>
      <p className="text-xs text-stone-500">{detail}</p>
    </div>
  )
}

function RoomCard({ room }: { room: ResidentRoom }) {
  const assignedPlaces = room.occupied + room.reserved

  return (
    <a
      aria-label={`Open ${roomName(room.roomCode)} details`}
      className="rounded-lg border border-[#f1dddd] bg-white p-4 transition hover:border-rose-300 hover:shadow-sm"
      href={`/mis/rooms/${encodeURIComponent(room.id)}`}
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-lg font-bold text-ink">{roomName(room.roomCode)}</h2>
        {room.active ? (
          <span className={`text-xs font-semibold ${room.available ? 'text-emerald-800' : 'text-stone-600'}`}>
            {room.available ? `${room.available} free` : 'Full'}
          </span>
        ) : (
          <span className="rounded border border-stone-300 bg-stone-100 px-2 py-0.5 text-xs font-semibold text-stone-600">
            Closed
          </span>
        )}
      </div>
      <p className="mt-1 text-xs text-stone-600">{wardLabel(room.residentSex)} · {room.location}</p>
      <div aria-label={`${room.occupied} occupied, ${room.reserved} reserved, ${room.available} free places`} className="mt-3 flex flex-wrap items-center gap-1.5">
        {Array.from({ length: room.capacity }, (_, index) => {
          const occupied = index < room.occupied
          const reserved = index >= room.occupied && index < assignedPlaces

          return (
            <span
              aria-hidden="true"
              className={`h-3 w-3 rounded-sm ${!room.active ? 'border border-stone-300' : occupied ? 'bg-wine-900' : reserved ? 'border border-dashed border-[#9b1850]' : 'border border-stone-400'}`}
              key={`${room.id}-place-${index}`}
            />
          )
        })}
        <span className="ml-1 text-xs text-stone-600">
          {assignedPlaces}/{room.capacity}
          {room.reserved > 0 ? ` · ${room.reserved} reserved` : ''}
        </span>
      </div>
      {room.occupants.length > 0 || room.reservations.length > 0 || room.available > 0 ? (
        <ul className="mt-3 space-y-1.5">
          {room.occupants.map((occupant) => (
            <li className="flex items-center gap-2 text-xs text-stone-700" key={occupant.id}>
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-rose-100 text-[10px] font-bold text-wine-900">
                {initials(occupant.fullName)}
              </span>
              <span className="truncate">{occupant.fullName}</span>
            </li>
          ))}
          {room.reservations.map((reservation) => (
            <li className="flex items-center gap-2 text-xs text-stone-700" key={reservation.id}>
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full border border-dashed border-[#9b1850] text-[10px] font-bold text-wine-900">
                R
              </span>
              <span className="truncate">{reservation.applicantName}</span>
              <span className="rounded border border-rose-200 px-1.5 py-0.5 text-[10px] text-wine-900">Reserved</span>
            </li>
          ))}
          {room.active && room.available > 0 && (
            <li className="flex items-center gap-2 text-xs text-stone-500">
              <span className="h-6 w-6 shrink-0 rounded-full border border-dashed border-stone-300" />
              Free place
            </li>
          )}
        </ul>
      ) : (
        <p className="mt-3 text-xs text-stone-500">{room.notes || 'Room closed'}</p>
      )}
    </a>
  )
}

function RoomDetailView({
  canAssignResidents,
  canEditRooms,
  detail,
  onAssign,
  onEdit,
}: {
  canAssignResidents: boolean
  canEditRooms: boolean
  detail: RoomDetail
  onAssign: (targetRoomId?: string) => void
  onEdit: () => void
}) {
  const { room, currentOccupants, pastOccupants, reservations } = detail
  const assignedCount = room.occupied + room.reserved

  return (
    <>
      <header className="space-y-4">
        <a className="inline-flex items-center gap-2 text-sm font-semibold text-stone-600 hover:text-wine-900" href="/mis/rooms">
          <ArrowLeft size={16} /> Back
        </a>
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#9b1850]">Room management</p>
            <h1 className="mt-1 text-2xl font-bold text-ink">{roomName(room.roomCode)}</h1>
            <p className="mt-1 text-sm text-stone-600">{wardLabel(room.residentSex)} · {room.location}</p>
            {room.notes && !room.active && <p className="mt-1 text-sm text-stone-500">{room.notes}</p>}
          </div>
          <div className="flex flex-wrap gap-2">
            {canEditRooms && (
              <button
                className="inline-flex min-h-10 items-center gap-2 rounded-md border border-rose-200 bg-white px-4 text-sm font-semibold text-wine-900"
                onClick={onEdit}
                type="button"
              >
                <Pencil size={15} /> Edit room
              </button>
            )}
            {canAssignResidents && room.active && room.available > 0 && (
              <button
                className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-4 text-sm font-semibold text-white"
                onClick={() => onAssign(room.id)}
                type="button"
              >
                <ArrowRightLeft size={15} /> Assign a resident here
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="grid overflow-hidden rounded-lg border border-[#f1dddd] bg-white md:grid-cols-3">
        <div className="border-b border-rose-100 px-4 py-3 md:border-b-0 md:border-r">
          <p className="text-xs text-stone-600">Capacity</p>
          <p className="mt-1 text-xl font-bold text-ink">{room.capacity}</p>
          <p className="mt-2 flex gap-1">
            {Array.from({ length: room.capacity }, (_, index) => (
              <span
                aria-hidden="true"
                className={`h-2.5 w-2.5 rounded-sm ${index < assignedCount ? 'bg-wine-900' : 'border border-stone-400'}`}
                key={`${room.id}-summary-${index}`}
              />
            ))}
          </p>
        </div>
        <div className="border-b border-rose-100 px-4 py-3 md:border-b-0 md:border-r">
          <p className="text-xs text-stone-600">Occupied</p>
          <p className="mt-1 text-xl font-bold text-ink">{room.occupied}</p>
          <p className="text-xs text-stone-500">
            {room.reserved ? `${room.reserved} reservation${room.reserved === 1 ? '' : 's'}` : 'No reservations'}
          </p>
        </div>
        <div className="px-4 py-3">
          <p className="text-xs text-stone-600">Free places</p>
          <p className="mt-1 text-xl font-bold text-ink">{room.available}</p>
          <p className="text-xs text-stone-500">{room.active ? (room.available ? 'Available for placement' : 'Room is full') : 'Room is closed'}</p>
        </div>
      </div>

      {reservations.length > 0 && (
        <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
          <h2 className="border-b border-rose-100 px-4 py-3 font-semibold text-ink">Reserved for applicants</h2>
          <ul className="divide-y divide-stone-100">
            {reservations.map((reservation) => (
              <li className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm" key={reservation.id}>
                <span className="font-medium text-ink">{reservation.applicantName}</span>
                <span className="text-stone-500">{reservation.admissionNumber}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
        <h2 className="border-b border-rose-100 px-4 py-3 font-semibold text-ink">Current occupants</h2>
        {currentOccupants.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-stone-600">No residents are currently assigned to this room.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-rose-50 text-xs text-stone-600">
                <tr>
                  <th className="px-4 py-3">Resident</th>
                  <th className="px-4 py-3">Since</th>
                  <th className="px-4 py-3">Care level</th>
                  <th className="px-4 py-3">Primary caregiver</th>
                  <th className="px-4 py-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {currentOccupants.map((occupant) => (
                  <tr key={occupant.id}>
                    <td className="px-4 py-3">
                      <a className="font-semibold text-wine-900 hover:underline" href={`/mis/residents/${encodeURIComponent(occupant.residentId)}`}>
                        {occupant.fullName}
                      </a>
                      <p className="text-xs text-stone-500">{occupant.residentNumber}</p>
                    </td>
                    <td className="px-4 py-3">{formatDate(occupant.assignedAt)}</td>
                    <td className="px-4 py-3">{careLevelLabel(occupant.careLevel)}</td>
                    <td className="px-4 py-3 text-stone-500">Not assigned</td>
                    <td className="px-4 py-3">
                      {canAssignResidents && (
                        <button className="font-semibold text-wine-900 hover:underline" onClick={() => onAssign()} type="button">
                          Transfer
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white">
        <h2 className="border-b border-rose-100 px-4 py-3 font-semibold text-ink">Past occupants</h2>
        {pastOccupants.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-stone-600">No past assignments recorded.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[620px] text-left text-sm">
              <thead className="bg-rose-50 text-xs text-stone-600">
                <tr>
                  <th className="px-4 py-3">Resident</th>
                  <th className="px-4 py-3">From</th>
                  <th className="px-4 py-3">Until</th>
                  <th className="px-4 py-3">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {pastOccupants.map((occupant) => (
                  <tr key={occupant.id}>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-ink">{occupant.fullName}</p>
                      <p className="text-xs text-stone-500">{occupant.residentNumber}</p>
                    </td>
                    <td className="px-4 py-3">{formatDate(occupant.assignedAt)}</td>
                    <td className="px-4 py-3">{formatDate(occupant.releasedAt)}</td>
                    <td className="px-4 py-3">{occupant.releaseReason ?? 'Not recorded'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  )
}
