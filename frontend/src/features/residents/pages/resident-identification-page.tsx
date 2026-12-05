import { ArrowLeft, LoaderCircle, Search, UserRoundCheck } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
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
  getResidentOutdoorHistory,
  recordResidentOutdoorEvent,
  searchResidentsManually,
  type ConfirmedIdentity,
  type OutdoorEvent,
} from '../resident-workflow-api'

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'
type Method = 'face' | 'qr' | 'manual'
interface Candidate {
  residentId: string
  method: Method
  fullName?: string
  residentNumber?: string
}

export default function ResidentIdentificationPage() {
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [method, setMethod] = useState<'face' | 'qr'>('face')
  const [candidate, setCandidate] = useState<Candidate | null>(null)
  const [confirmed, setConfirmed] = useState<ConfirmedIdentity | null>(null)
  const [lastOutdoorEvent, setLastOutdoorEvent] = useState<OutdoorEvent | null>(null)
  const [manualCandidates, setManualCandidates] = useState<Candidate[]>([])
  const [query, setQuery] = useState('')
  const [failures, setFailures] = useState({ faceFailures: 0, qrFailures: 0, manualSearchAvailable: false })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [isRecordingEvent, setIsRecordingEvent] = useState(false)
  const [outdoorNote, setOutdoorNote] = useState('')
  const sessionId = getIdentitySessionId()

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
    try {
      const result = await identifyByFace(sessionId, descriptor)
      setCandidate({ residentId: result.candidate.residentId, method: 'face' })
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

  const handleQrScan = useCallback(async (payload: string) => {
    setBusy(true)
    setError('')
    setCandidate(null)
    setConfirmed(null)
    try {
      const result = await identifyByQr(sessionId, payload)
      setCandidate({ residentId: result.candidate.residentId, method: 'qr' })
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

  async function handleSearch(event: React.FormEvent<HTMLFormElement>) {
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
      setLastOutdoorEvent(null)
      setOutdoorNote('')
      setCandidate(null)
      setManualCandidates([])
      try {
        const history = await getResidentOutdoorHistory(resident.id)
        setLastOutdoorEvent(history[0] ?? null)
      } catch (historyError) {
        setError(historyError instanceof Error ? historyError.message : 'Outdoor movement history could not be loaded.')
      }
    } catch (confirmError) {
      setError(confirmError instanceof Error ? confirmError.message : 'Caregiver confirmation could not be recorded.')
    } finally {
      setBusy(false)
    }
  }

  async function handleOutdoorEvent(eventType: OutdoorEvent['eventType']) {
    if (!confirmed) return
    setIsRecordingEvent(true)
    setError('')
    try {
      const event = await recordResidentOutdoorEvent(confirmed.id, {
        eventType,
        notes: outdoorNote.trim() || null,
      })
      setLastOutdoorEvent(event)
      setOutdoorNote('')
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

  if (pageState === 'loading') return <main className="grid min-h-screen place-items-center bg-rose-50"><LoaderCircle className="animate-spin text-wine-900" /></main>
  if (pageState !== 'ready' || !session) {
    return <main className="grid min-h-screen place-items-center bg-rose-50 px-4"><section className="max-w-md rounded-xl border border-rose-200 bg-white p-7"><h1 className="text-xl font-bold text-wine-950">{pageState === 'forbidden' ? 'Identification access restricted' : 'Identification unavailable'}</h1><p className="mt-2 text-sm text-stone-600">{pageState === 'forbidden' ? 'Resident identification is available only in the caregiver portal.' : error}</p><a className="mt-5 inline-flex items-center gap-2 font-semibold text-wine-900" href="/outdoor"><ArrowLeft size={16} />Return to caregiver portal</a></section></main>
  }

  return (
    <main className="min-h-screen bg-rose-50 px-4 py-6 sm:px-8 sm:py-10">
      <div className="mx-auto max-w-6xl overflow-hidden rounded-xl border border-rose-200 bg-white shadow-sm">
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
        <header>
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#9b1850]">Caregiver tools</p>
          <h1 className="mt-1 text-2xl font-bold text-ink">Resident Identification</h1>
          <p className="mt-1 text-sm text-stone-600">Identify an active resident by face or QR wristband. Always confirm the result with the caregiver before viewing details.</p>
        </header>
        {error && <p aria-live="polite" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">{error}</p>}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(280px,0.85fr)]">
          <section className="rounded-lg border border-[#f1dddd] bg-white p-4 sm:p-5">
            <div className="mb-4 flex gap-2">
              <button aria-pressed={method === 'face'} className={`rounded-md px-4 py-2 text-sm font-semibold ${method === 'face' ? 'bg-wine-900 text-white' : 'bg-rose-50 text-wine-900'}`} onClick={() => { setMethod('face'); setCandidate(null); setConfirmed(null); setError('') }} type="button">Face match</button>
              <button aria-pressed={method === 'qr'} className={`rounded-md px-4 py-2 text-sm font-semibold ${method === 'qr' ? 'bg-wine-900 text-white' : 'bg-rose-50 text-wine-900'}`} onClick={() => { setMethod('qr'); setCandidate(null); setConfirmed(null); setError('') }} type="button">QR wristband</button>
            </div>
            {method === 'face' ? (
              <FaceCapture disabled={busy} onDescriptor={(descriptor) => void handleFaceDescriptor(descriptor)} />
            ) : !busy && !candidate && !confirmed ? (
              <QrCameraScanner onScan={handleQrScan} />
            ) : (
              <div className="grid aspect-video place-items-center rounded-xl bg-stone-950 px-5 text-center text-sm text-white">
                QR camera paused
              </div>
            )}
            {busy && <p className="mt-3 inline-flex items-center gap-2 text-sm text-stone-600"><LoaderCircle className="animate-spin" size={16} />Checking resident records</p>}
          </section>

          <aside className="space-y-4">
            <section className="rounded-lg border border-[#f1dddd] bg-white p-4">
              <h2 className="font-semibold text-ink">Manual search</h2>
              <p className="mt-1 text-xs leading-5 text-stone-600">Unlocks only after 20 failed face matches and 20 failed QR scans in this session. Failures are capped at 50 per method.</p>
              <p className="mt-3 text-xs font-semibold text-stone-700">Face: {failures.faceFailures}/20 · QR: {failures.qrFailures}/20</p>
              {failures.manualSearchAvailable ? (
                <form className="mt-3 flex gap-2" onSubmit={(event) => void handleSearch(event)}>
                  <input aria-label="Search resident name or number" className="min-w-0 flex-1 rounded-md border border-stone-300 px-3 text-sm" minLength={2} onChange={(event) => setQuery(event.target.value)} placeholder="Name or resident number" value={query} />
                  <button className="inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-3 text-sm font-semibold text-white disabled:opacity-50" disabled={busy || query.trim().length < 2} type="submit"><Search size={16} />Search</button>
                </form>
              ) : <p className="mt-3 text-xs text-stone-500">Manual search is currently locked.</p>}
            </section>

            {candidate && (
              <section className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                <h2 className="font-semibold text-amber-950">Caregiver confirmation required</h2>
                <p className="mt-1 text-sm text-amber-900">Ask the caregiver to confirm this resident before displaying personal details.</p>
                <button className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-md bg-wine-900 px-3 text-sm font-semibold text-white disabled:opacity-50" disabled={busy} onClick={() => void handleConfirm(candidate)} type="button"><UserRoundCheck size={16} />Confirm with caregiver</button>
              </section>
            )}

            {manualCandidates.map((item) => (
              <section className="flex items-center justify-between gap-3 rounded-lg border border-[#f1dddd] bg-white p-3" key={item.residentId}>
                <div><p className="font-semibold">{item.fullName}</p><p className="text-xs text-stone-600">{item.residentNumber}</p></div>
                <button className="rounded-md bg-wine-900 px-3 py-2 text-xs font-semibold text-white disabled:opacity-50" disabled={busy} onClick={() => setCandidate(item)} type="button">Select</button>
              </section>
            ))}

            {confirmed && (
              <section aria-live="polite" className="rounded-lg border border-emerald-200 bg-emerald-50 p-4" role="status">
                <p className="text-xs font-bold uppercase tracking-wide text-emerald-800">Caregiver confirmed</p>
                <h2 className="mt-1 text-lg font-bold text-emerald-950">{confirmed.fullName}</h2>
                <dl className="mt-3 grid grid-cols-2 gap-2 text-sm"><div><dt className="text-xs text-emerald-800">Resident number</dt><dd className="font-semibold">{confirmed.residentNumber}</dd></div><div><dt className="text-xs text-emerald-800">Sex</dt><dd className="font-semibold">{confirmed.sex === 'unknown' ? 'Not recorded' : confirmed.sex}</dd></div><div><dt className="text-xs text-emerald-800">{confirmed.birthDate ? 'Birth date' : 'Estimated age'}</dt><dd className="font-semibold">{confirmed.birthDate ?? (confirmed.estimatedAge === null ? 'Not recorded' : `~${confirmed.estimatedAge} years`)}</dd></div></dl>
                <div className="mt-4 border-t border-emerald-200 pt-4">
                  <p className="text-sm font-semibold text-emerald-950">
                    Current status: {lastOutdoorEvent?.eventType === 'out' ? 'Outside the Home' : lastOutdoorEvent?.eventType === 'in' ? 'At the Home' : 'No movement recorded'}
                  </p>
                  <label className="mt-3 grid gap-1 text-xs font-semibold text-emerald-900">
                    Movement note (optional)
                    <input className="min-h-9 rounded-md border border-emerald-300 bg-white px-2 text-sm font-normal text-ink" maxLength={500} onChange={(event) => setOutdoorNote(event.currentTarget.value)} value={outdoorNote} />
                  </label>
                  <button
                    className="mt-3 min-h-9 rounded-md bg-wine-900 px-3 text-sm font-semibold text-white disabled:opacity-50"
                    disabled={isRecordingEvent || lastOutdoorEvent?.eventType === 'out'}
                    onClick={() => void handleOutdoorEvent('out')}
                    type="button"
                  >
                    {isRecordingEvent && lastOutdoorEvent?.eventType !== 'out' ? 'Saving…' : 'Record going out'}
                  </button>
                  <button
                    className="ml-2 mt-3 min-h-9 rounded-md border border-wine-900 px-3 text-sm font-semibold text-wine-900 disabled:opacity-50"
                    disabled={isRecordingEvent || lastOutdoorEvent?.eventType !== 'out'}
                    onClick={() => void handleOutdoorEvent('in')}
                    type="button"
                  >
                    {isRecordingEvent && lastOutdoorEvent?.eventType === 'out' ? 'Saving…' : 'Record return'}
                  </button>
                </div>
                <button className="mt-4 text-sm font-semibold text-wine-900 underline" onClick={() => { setConfirmed(null); setLastOutdoorEvent(null); setOutdoorNote(''); setManualCandidates([]); setCandidate(null) }} type="button">Identify another resident</button>
              </section>
            )}
          </aside>
        </div>
        </section>
      </div>
    </main>
  )
}
