import {
  ArrowLeft,
  CalendarClock,
  CircleCheck,
  CircleX,
  LoaderCircle,
  MapPin,
  Search,
  UserRound,
  UserRoundCheck,
} from 'lucide-react'
import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import logo from '../../../assets/logo.png'
import FaceCapture from '../components/face-capture'
import QrCameraScanner from '../components/qr-camera-scanner'
import { getIdentitySessionId } from '../identity-session'
import {
  confirmResidentIdentity,
  getIdentificationFailureCounts,
  identifyByFace,
  identifyByQr,
  recordIdentificationFailure,
  recordOutdoorMovement,
  rejectResidentIdentity,
  searchResidentsManually,
  type ConfirmedIdentity,
  type IdentificationCandidate,
} from '../resident-workflow-api'

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'
type Candidate = IdentificationCandidate

const outingPurposes = [
  { value: 'church_activity', label: 'Church or parish activity' },
  { value: 'medical_checkup', label: 'Medical check-up' },
  { value: 'recreational_outing', label: 'Recreational outing' },
  { value: 'family_visit', label: 'Family visit' },
  { value: 'errand', label: 'Errand' },
  { value: 'other', label: 'Other' },
] as const

function localDateTimeValue(value: Date) {
  const timezoneOffset = value.getTimezoneOffset() * 60_000
  return new Date(value.getTime() - timezoneOffset).toISOString().slice(0, 16)
}

function isOutingPurpose(value: string): value is (typeof outingPurposes)[number]['value'] {
  return outingPurposes.some((purpose) => purpose.value === value)
}

function ResidentPortrait({
  candidate,
  size = 'large',
}: {
  candidate: Candidate
  size?: 'small' | 'large'
}) {
  const [unavailable, setUnavailable] = useState(false)
  const sizeClass = size === 'large' ? 'size-20' : 'size-12'

  if (!candidate.profilePhotoUrl || unavailable) {
    return (
      <span className={`grid ${sizeClass} shrink-0 place-items-center rounded-full bg-rose-100 text-wine-900`}>
        <UserRound aria-hidden="true" size={size === 'large' ? 34 : 24} />
      </span>
    )
  }

  return (
    <img
      alt={`Profile portrait of ${candidate.fullName}`}
      className={`${sizeClass} shrink-0 rounded-full object-cover`}
      onError={() => setUnavailable(true)}
      src={candidate.profilePhotoUrl}
    />
  )
}

export default function ResidentIdentificationPage() {
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [method, setMethod] = useState<'face' | 'qr'>('face')
  const [candidate, setCandidate] = useState<Candidate | null>(null)
  const [confirmed, setConfirmed] = useState<ConfirmedIdentity | null>(null)
  const [confirmedCandidate, setConfirmedCandidate] = useState<Candidate | null>(null)
  const [lastMovementType, setLastMovementType] = useState<'out' | 'in' | null>(null)
  const [manualCandidates, setManualCandidates] = useState<Candidate[]>([])
  const [query, setQuery] = useState('')
  const [failures, setFailures] = useState({ faceFailures: 0, qrFailures: 0, manualSearchAvailable: false })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [isRecordingEvent, setIsRecordingEvent] = useState(false)
  const [outdoorNote, setOutdoorNote] = useState('')
  const [purposeKey, setPurposeKey] = useState<(typeof outingPurposes)[number]['value']>('medical_checkup')
  const [purposeOtherDetail, setPurposeOtherDetail] = useState('')
  const [destination, setDestination] = useState('')
  const [expectedReturnAt, setExpectedReturnAt] = useState('')
  const [currentTime, setCurrentTime] = useState<number | null>(null)
  const sessionId = getIdentitySessionId()

  useEffect(() => {
    const updateCurrentTime = () => setCurrentTime(Date.now())
    updateCurrentTime()
    const intervalId = window.setInterval(updateCurrentTime, 30_000)

    return () => window.clearInterval(intervalId)
  }, [])

  useEffect(() => {
    let active = true
    async function initialize() {
      try {
        const restoredSession = await restoreAuthSession()
        if (!active) return
        if (!restoredSession) {
          window.location.replace('/outdoor/login')
          return
        }
        if (restoredSession.context !== 'outdoor') {
          window.location.replace(`/${restoredSession.context}`)
          return
        }
        if (restoredSession.staff.roleKey !== 'caregiver') {
          setPageState('forbidden')
          return
        }
        const currentFailures = await getIdentificationFailureCounts(sessionId)
        if (active) {
          setSession(restoredSession)
          setFailures(currentFailures)
          setPageState('ready')
        }
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Resident identification could not be opened.')
          setPageState('error')
        }
      }
    }
    void initialize()
    return () => {
      active = false
    }
  }, [sessionId])

  const handleFaceDescriptor = useCallback(async (descriptor: number[]) => {
    setBusy(true)
    setError('')
    setCandidate(null)
    setConfirmed(null)
    setConfirmedCandidate(null)
    try {
      const result = await identifyByFace(sessionId, descriptor)
      setCandidate(result.candidate)
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : 'The face could not be identified.')
      try {
        setFailures(await getIdentificationFailureCounts(sessionId))
      } catch (countError) {
        setError(countError instanceof Error ? countError.message : 'Scan failed and failure counts could not be refreshed.')
      }
    } finally {
      setBusy(false)
    }
  }, [sessionId])

  const handleLocalFaceFailure = useCallback(async () => {
    setBusy(true)
    setError('')
    try {
      setFailures(await recordIdentificationFailure(sessionId, 'face'))
    } catch (failureError) {
      setError(failureError instanceof Error ? failureError.message : 'The failed face scan could not be recorded.')
    } finally {
      setBusy(false)
    }
  }, [sessionId])

  const handleQrScan = useCallback(async (payload: string) => {
    setBusy(true)
    setError('')
    setCandidate(null)
    setConfirmed(null)
    setConfirmedCandidate(null)
    try {
      const result = await identifyByQr(sessionId, payload)
      setCandidate(result.candidate)
    } catch (scanError) {
      setError(scanError instanceof Error ? scanError.message : 'The wristband could not be identified.')
      try {
        setFailures(await getIdentificationFailureCounts(sessionId))
      } catch (countError) {
        setError(countError instanceof Error ? countError.message : 'Scan failed and failure counts could not be refreshed.')
      }
    } finally {
      setBusy(false)
    }
  }, [sessionId])

  async function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const result = await searchResidentsManually(sessionId, query)
      setManualCandidates(result.candidates)
      setFailures({ faceFailures: result.faceFailures, qrFailures: result.qrFailures, manualSearchAvailable: true })
      setCandidate(null)
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : 'Residents could not be searched.')
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirm(item: Candidate) {
    setBusy(true)
    setError('')
    try {
      const resident = await confirmResidentIdentity(sessionId, item.method, item.residentId)
      setConfirmed(resident)
      setConfirmedCandidate(item)
      setLastMovementType(resident.outdoorStatus)
      setOutdoorNote('')
      setCandidate(null)
      setManualCandidates([])
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : 'Caregiver confirmation could not be recorded.')
    } finally {
      setBusy(false)
    }
  }

  async function handleRejectCandidate() {
    if (!candidate) return
    setBusy(true)
    setError('')
    try {
      const result = await rejectResidentIdentity(sessionId, candidate.method, candidate.residentId)
      setFailures({
        faceFailures: result.faceFailures,
        qrFailures: result.qrFailures,
        manualSearchAvailable:
          result.faceFailures >= 20 && result.qrFailures >= 20,
      })
      setCandidate(null)
      setConfirmed(null)
      setConfirmedCandidate(null)
      if (candidate.method !== 'manual') setManualCandidates([])
    } catch (rejectError) {
      setError(rejectError instanceof Error ? rejectError.message : 'The resident candidate could not be declined.')
    } finally {
      setBusy(false)
    }
  }

  async function handleOutdoorEvent(eventType: 'out' | 'in') {
    if (!confirmed || !confirmedCandidate) return
    setIsRecordingEvent(true)
    setError('')
    try {
      const event =
        eventType === 'out'
          ? await recordOutdoorMovement({
              sessionId,
              residentId: confirmed.id,
              method: confirmedCandidate.method,
              eventType,
              purposeKey,
              purposeOtherDetail:
                purposeKey === 'other' ? purposeOtherDetail.trim() || null : null,
              destination: destination.trim(),
              expectedReturnAt: new Date(expectedReturnAt).toISOString(),
              notes: outdoorNote.trim() || null,
            })
          : await recordOutdoorMovement({
              sessionId,
              residentId: confirmed.id,
              method: confirmedCandidate.method,
              eventType,
            })
      setLastMovementType(event.eventType)
      if (eventType === 'out') {
        setOutdoorNote('')
        setPurposeKey('medical_checkup')
        setPurposeOtherDetail('')
        setDestination('')
        setExpectedReturnAt('')
      }
    } catch (recordError) {
      setError(recordError instanceof Error ? recordError.message : 'The resident movement could not be recorded.')
    } finally {
      setIsRecordingEvent(false)
    }
  }

  async function handleSignOut() {
    try {
      await signOut()
      window.location.replace('/outdoor/login')
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : 'We could not end your session.')
    }
  }

  const expectedReturnTimestamp = expectedReturnAt
    ? new Date(expectedReturnAt).getTime()
    : Number.NaN
  const outingDetailsComplete =
    purposeKey !== 'other' || purposeOtherDetail.trim().length >= 2
  const canRecordDeparture =
    destination.trim().length >= 2 &&
    Number.isFinite(expectedReturnTimestamp) &&
    currentTime !== null &&
    expectedReturnTimestamp > currentTime + 60_000 &&
    outingDetailsComplete

  if (pageState === 'loading') {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50">
        <LoaderCircle aria-label="Loading caregiver portal" className="animate-spin text-wine-900" />
      </main>
    )
  }

  if (pageState !== 'ready' || !session) {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4">
        <section className="max-w-md rounded-2xl border border-rose-200 bg-white p-7 shadow-sm">
          <h1 className="text-xl font-bold text-wine-950">
            {pageState === 'forbidden' ? 'Identification access restricted' : 'Identification unavailable'}
          </h1>
          <p className="mt-2 text-sm text-stone-600">
            {pageState === 'forbidden'
              ? 'Resident identification is available only to caregivers signed in to the separate portal.'
              : error}
          </p>
          <a className="mt-5 inline-flex items-center gap-2 font-semibold text-wine-900" href="/outdoor">
            <ArrowLeft aria-hidden="true" size={16} />
            Return to caregiver portal
          </a>
        </section>
      </main>
    )
  }

  const canChangeMethod = !candidate && !confirmed && !busy
  const minimumReturnTime =
    currentTime === null ? '' : localDateTimeValue(new Date(currentTime + 60_000))

  return (
    <main className="min-h-screen bg-rose-50 px-4 py-6 sm:px-8 sm:py-10">
      <div className="mx-auto max-w-6xl overflow-hidden rounded-2xl border border-rose-200 bg-white shadow-sm">
        <header className="flex items-center justify-between gap-4 border-b border-rose-100 px-5 py-4 sm:px-8">
          <a aria-label="Kanlungan ni Maria caregiver portal" href="/outdoor">
            <img alt="Kanlungan ni Maria" className="h-12 w-auto" src={logo} />
          </a>
          <div className="flex items-center gap-3">
            <span className="hidden text-right text-sm sm:block">
              <span className="block font-semibold">{session.staff.fullName}</span>
              <span className="capitalize text-stone-500">Caregiver portal</span>
            </span>
            <button className="rounded-md border border-wine-900 px-3 py-2 text-sm font-semibold text-wine-900" onClick={() => void handleSignOut()} type="button">Sign out</button>
          </div>
        </header>
        <section className="space-y-5 p-4 sm:p-8">
          <header className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#9b1850]">
                Separate caregiver portal
              </p>
              <h1 className="mt-1 text-2xl font-bold text-ink sm:text-3xl">Outdoor In/Out</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-stone-600">
                Identify the resident, check the photo with the caregiver, then record the outing or return.
              </p>
            </div>
            <p className="rounded-full bg-rose-50 px-3 py-1.5 text-xs font-semibold text-wine-900">
              Facial recognition is the recommended method
            </p>
          </header>

          {error && (
            <p aria-live="polite" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
              {error}
            </p>
          )}

          <div className="grid gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(300px,0.9fr)]">
            <section className="rounded-xl border border-[#f1dddd] bg-white p-4 sm:p-5">
              <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Identification method">
                <button
                  aria-pressed={method === 'face'}
                  className={`min-h-10 rounded-lg px-4 text-sm font-semibold transition ${method === 'face' ? 'bg-wine-900 text-white' : 'bg-rose-50 text-wine-900 hover:bg-rose-100'} disabled:cursor-not-allowed disabled:opacity-60`}
                  disabled={!canChangeMethod}
                  onClick={() => { setMethod('face'); setError('') }}
                  type="button"
                >
                  Face scan
                </button>
                <button
                  aria-pressed={method === 'qr'}
                  className={`min-h-10 rounded-lg px-4 text-sm font-semibold transition ${method === 'qr' ? 'bg-wine-900 text-white' : 'bg-rose-50 text-wine-900 hover:bg-rose-100'} disabled:cursor-not-allowed disabled:opacity-60`}
                  disabled={!canChangeMethod}
                  onClick={() => { setMethod('qr'); setError('') }}
                  type="button"
                >
                  QR wristband
                </button>
              </div>

              {candidate ? (
                <div className="grid min-h-72 place-items-center rounded-xl bg-rose-50 p-6 text-center">
                  <div>
                    <CircleCheck className="mx-auto text-wine-900" size={34} />
                    <p className="mt-3 font-semibold text-ink">Resident match ready for review</p>
                    <p className="mt-1 text-sm text-stone-600">Check the photo with the caregiver before confirming.</p>
                  </div>
                </div>
              ) : confirmed ? (
                <div className="grid min-h-72 place-items-center rounded-xl bg-emerald-50 p-6 text-center">
                  <div>
                    <CircleCheck className="mx-auto text-emerald-700" size={34} />
                    <p className="mt-3 font-semibold text-emerald-950">Identity confirmed</p>
                    <p className="mt-1 text-sm text-emerald-800">Record the resident's departure or return.</p>
                  </div>
                </div>
              ) : method === 'face' ? (
                <FaceCapture
                  disabled={busy}
                  onDescriptor={(descriptor) => void handleFaceDescriptor(descriptor)}
                  onScanFailure={() => void handleLocalFaceFailure()}
                />
              ) : (
                <QrCameraScanner onScan={handleQrScan} />
              )}
              {busy && (
                <p className="mt-3 inline-flex items-center gap-2 text-sm text-stone-600">
                  <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />
                  Checking resident records
                </p>
              )}
              <p className="mt-4 text-xs leading-5 text-stone-500">
                Camera images are processed in this browser. The portal sends only the face descriptor or QR credential for matching.
              </p>
            </section>

            <aside className="space-y-4">
              {failures.manualSearchAvailable && (
                <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                  <h2 className="font-semibold text-amber-950">Alternative resident search</h2>
                  <p className="mt-1 text-xs leading-5 text-amber-900">
                    Available after 20 failed attempts with both face and QR identification.
                  </p>
                  <form className="mt-3 flex gap-2" onSubmit={(event) => void handleSearch(event)}>
                    <input
                      aria-label="Search resident name or number"
                      className="min-w-0 flex-1 rounded-lg border border-amber-300 bg-white px-3 text-sm"
                      minLength={2}
                      onChange={(event) => setQuery(event.currentTarget.value)}
                      placeholder="Name or resident number"
                      value={query}
                    />
                    <button
                      className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-wine-900 px-3 text-sm font-semibold text-white disabled:opacity-50"
                      disabled={busy || query.trim().length < 2}
                      type="submit"
                    >
                      <Search aria-hidden="true" size={16} />
                      Search
                    </button>
                  </form>
                  <p className="mt-2 text-xs text-amber-900">
                    Failed scans: face {failures.faceFailures}/50 · QR {failures.qrFailures}/50
                  </p>
                </section>
              )}

              {candidate && (
                <section className="rounded-xl border border-amber-200 bg-amber-50 p-4">
                  <p className="text-xs font-bold uppercase tracking-wide text-amber-900">
                    Verify before confirming
                  </p>
                  <div className="mt-4 flex items-center gap-4">
                    <ResidentPortrait candidate={candidate} />
                    <div className="min-w-0">
                      <h2 className="text-lg font-bold text-amber-950">{candidate.fullName}</h2>
                      <p className="mt-1 text-sm text-amber-900">{candidate.residentNumber}</p>
                      {!candidate.profilePhotoUrl && (
                        <p className="mt-1 text-xs text-amber-800">Profile photo unavailable</p>
                      )}
                    </div>
                  </div>
                  <p className="mt-4 text-sm leading-5 text-amber-900">
                    Does the resident and profile photo match?
                  </p>
                  <div className="mt-4 flex flex-wrap gap-2">
                    <button
                      className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-wine-900 px-3 text-sm font-semibold text-white disabled:opacity-50"
                      disabled={busy}
                      onClick={() => void handleConfirm(candidate)}
                      type="button"
                    >
                      <UserRoundCheck aria-hidden="true" size={16} />
                      Confirm resident
                    </button>
                    <button
                      className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-amber-800 px-3 text-sm font-semibold text-amber-950 disabled:opacity-50"
                      disabled={busy}
                      onClick={() => void handleRejectCandidate()}
                      type="button"
                    >
                      <CircleX aria-hidden="true" size={16} />
                      Not this resident
                    </button>
                  </div>
                </section>
              )}

              {!candidate && !confirmed && manualCandidates.length > 0 && (
                <section className="space-y-2" aria-label="Resident search results">
                  {manualCandidates.map((item) => (
                    <article
                      className="flex items-center justify-between gap-3 rounded-xl border border-[#f1dddd] bg-white p-3"
                      key={item.residentId}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <ResidentPortrait candidate={item} size="small" />
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{item.fullName}</p>
                          <p className="text-xs text-stone-600">{item.residentNumber}</p>
                        </div>
                      </div>
                      <button
                        className="min-h-9 shrink-0 rounded-lg bg-wine-900 px-3 text-xs font-semibold text-white disabled:opacity-50"
                        disabled={busy}
                        onClick={() => setCandidate(item)}
                        type="button"
                      >
                        Review
                      </button>
                    </article>
                  ))}
                </section>
              )}

              {confirmed && confirmedCandidate && (
                <section aria-live="polite" className="rounded-xl border border-emerald-200 bg-emerald-50 p-4" role="status">
                  <p className="text-xs font-bold uppercase tracking-wide text-emerald-800">
                    Identity confirmed
                  </p>
                  <div className="mt-3 flex items-center gap-4">
                    <ResidentPortrait candidate={confirmedCandidate} />
                    <div>
                      <h2 className="text-lg font-bold text-emerald-950">{confirmed.fullName}</h2>
                      <p className="mt-1 text-sm text-emerald-800">{confirmed.residentNumber}</p>
                    </div>
                  </div>
                  <div className="mt-4 border-t border-emerald-200 pt-4">
                    <p className="text-sm font-semibold text-emerald-950">
                      Current status: {lastMovementType === 'out' ? 'Outside the Home' : 'At the Home'}
                    </p>

                    {lastMovementType === 'out' ? (
                      <button
                        className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg bg-wine-900 px-4 text-sm font-semibold text-white disabled:opacity-50"
                        disabled={isRecordingEvent}
                        onClick={() => void handleOutdoorEvent('in')}
                        type="button"
                      >
                        {isRecordingEvent ? (
                          <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />
                        ) : (
                          <CircleCheck aria-hidden="true" size={16} />
                        )}
                        Record resident's return
                      </button>
                    ) : (
                      <form
                        className="mt-4 space-y-3"
                        onSubmit={(event) => {
                          event.preventDefault()
                          void handleOutdoorEvent('out')
                        }}
                      >
                        <label className="grid gap-1 text-xs font-semibold text-emerald-950">
                          Outing purpose
                          <select
                            className="min-h-10 rounded-lg border border-emerald-300 bg-white px-3 text-sm font-normal text-ink"
                            onChange={(event) => {
                              const value = event.currentTarget.value
                              if (isOutingPurpose(value)) setPurposeKey(value)
                            }}
                            required
                            value={purposeKey}
                          >
                            {outingPurposes.map((purpose) => (
                              <option key={purpose.value} value={purpose.value}>{purpose.label}</option>
                            ))}
                          </select>
                        </label>
                        {purposeKey === 'other' && (
                          <label className="grid gap-1 text-xs font-semibold text-emerald-950">
                            Specify the outing purpose
                            <input
                              className="min-h-10 rounded-lg border border-emerald-300 bg-white px-3 text-sm font-normal text-ink"
                              maxLength={160}
                              minLength={2}
                              onChange={(event) => setPurposeOtherDetail(event.currentTarget.value)}
                              required
                              value={purposeOtherDetail}
                            />
                          </label>
                        )}
                        <label className="grid gap-1 text-xs font-semibold text-emerald-950">
                          Destination
                          <span className="relative">
                            <MapPin aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" size={16} />
                            <input
                              className="min-h-10 w-full rounded-lg border border-emerald-300 bg-white pl-9 pr-3 text-sm font-normal text-ink"
                              maxLength={200}
                              minLength={2}
                              onChange={(event) => setDestination(event.currentTarget.value)}
                              required
                              value={destination}
                            />
                          </span>
                        </label>
                        <label className="grid gap-1 text-xs font-semibold text-emerald-950">
                          Expected return
                          <span className="relative">
                            <CalendarClock aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-stone-400" size={16} />
                            <input
                              className="min-h-10 w-full rounded-lg border border-emerald-300 bg-white pl-9 pr-3 text-sm font-normal text-ink"
                              min={minimumReturnTime}
                              onChange={(event) => setExpectedReturnAt(event.currentTarget.value)}
                              required
                              type="datetime-local"
                              value={expectedReturnAt}
                            />
                          </span>
                        </label>
                        <label className="grid gap-1 text-xs font-semibold text-emerald-950">
                          Movement note (optional)
                          <input
                            className="min-h-10 rounded-lg border border-emerald-300 bg-white px-3 text-sm font-normal text-ink"
                            maxLength={1000}
                            onChange={(event) => setOutdoorNote(event.currentTarget.value)}
                            value={outdoorNote}
                          />
                        </label>
                        <p className="text-xs text-emerald-800">
                          Accompanying caregiver: {session.staff.fullName}
                        </p>
                        <button
                          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-wine-900 px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                          disabled={isRecordingEvent || !canRecordDeparture}
                          type="submit"
                        >
                          {isRecordingEvent ? (
                            <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />
                          ) : (
                            <CircleCheck aria-hidden="true" size={16} />
                          )}
                          Record resident going out
                        </button>
                      </form>
                    )}
                  </div>
                  <button
                    className="mt-4 text-sm font-semibold text-wine-900 underline underline-offset-2"
                    onClick={() => {
                      setConfirmed(null)
                      setConfirmedCandidate(null)
                      setLastMovementType(null)
                      setOutdoorNote('')
                      setManualCandidates([])
                      setCandidate(null)
                      setError('')
                    }}
                    type="button"
                  >
                    Identify another resident
                  </button>
                </section>
              )}
            </aside>
          </div>
        </section>
      </div>
    </main>
  )
}
