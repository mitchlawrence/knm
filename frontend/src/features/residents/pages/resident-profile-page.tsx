import { ArrowLeft, LoaderCircle, Plus, UserRound } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { getStaffPermissions, restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../../mis/components/mis-layout'
import MisPageLoading from '../../mis/components/mis-page-loading'
import { getResident, type ResidentRecord } from '../api'
import FaceCapture, { residentFaceModelVersion } from '../components/face-capture'
import QrCodeDisplay from '../components/qr-code-display'
import {
  assignResidentRoom,
  createResidentCaseRecord,
  createResidentHealthAssessment,
  createResidentPrescription,
  createResidentRelative,
  dischargeResident,
  enrollResidentFace,
  getResidentBiometricStatus,
  getResidentCaseRecords,
  getResidentDocuments,
  getResidentDocumentDownloadUrl,
  getResidentHealthAssessments,
  getResidentOutdoorHistory,
  getResidentPrescriptions,
  getResidentRelatives,
  getResidentRoomHistory,
  issueResidentQrCredential,
  listRooms,
  recordResidentOutdoorEvent,
  uploadResidentDocument,
  type HealthAssessment,
  type OutdoorEvent,
  type ResidentBiometricStatus,
  type ResidentCaseRecord,
  type ResidentDocument,
  type ResidentPrescription,
  type ResidentRelative,
  type ResidentRoom,
  type ResidentRoomAssignment,
} from '../resident-workflow-api'

type ProfileTab =
  | 'overview'
  | 'case'
  | 'health'
  | 'room'
  | 'outdoor'
  | 'documents'
  | 'biometrics'

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'

const tabLabels: Array<{ key: ProfileTab; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'case', label: 'Case' },
  { key: 'health', label: 'Health' },
  { key: 'room', label: 'Room history' },
  { key: 'outdoor', label: 'Outdoor history' },
  { key: 'documents', label: 'Documents' },
  { key: 'biometrics', label: 'Biometrics' },
]

const caseCategories: Array<{ key: ResidentCaseRecord['category']; label: string }> = [
  { key: 'investigation', label: 'Investigation' },
  { key: 'follow_up', label: 'Follow-up' },
  { key: 'other', label: 'Other' },
]

const documentTypes: Array<{ key: ResidentDocument['documentType']; label: string }> = [
  { key: 'profile_photo', label: 'Profile photo' },
  { key: 'identification', label: 'Identification' },
  { key: 'referral', label: 'Referral' },
  { key: 'medical', label: 'Medical' },
  { key: 'other', label: 'Other' },
]

function displayDate(value: string | null) {
  if (!value) {
    return 'Not recorded'
  }

  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

function displayDateTime(value: string) {
  return new Date(value).toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function calculateAge(birthDate: string | null, estimatedAge: number | null) {
  if (!birthDate) {
    return estimatedAge
  }

  const [year, month, day] = birthDate.split('-').map(Number)
  const today = new Date()
  let age = today.getFullYear() - year

  if (today.getMonth() + 1 < month || (today.getMonth() + 1 === month && today.getDate() < day)) {
    age -= 1
  }

  return age
}

function getResidentIdFromPath() {
  const rawId = window.location.pathname.split('/')[3] ?? ''

  try {
    return decodeURIComponent(rawId)
  } catch {
    return ''
  }
}

export default function ResidentProfilePage() {
  const residentId = getResidentIdFromPath()
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [permissions, setPermissions] = useState<string[]>([])
  const [resident, setResident] = useState<ResidentRecord | null>(null)
  const [activeTab, setActiveTab] = useState<ProfileTab>('overview')
  const [pageError, setPageError] = useState('')
  const [tabError, setTabError] = useState('')
  const [notice, setNotice] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const [caseRecords, setCaseRecords] = useState<ResidentCaseRecord[]>([])
  const [relatives, setRelatives] = useState<ResidentRelative[]>([])
  const [healthAssessments, setHealthAssessments] = useState<HealthAssessment[]>([])
  const [prescriptions, setPrescriptions] = useState<ResidentPrescription[]>([])
  const [roomHistory, setRoomHistory] = useState<ResidentRoomAssignment[]>([])
  const [rooms, setRooms] = useState<ResidentRoom[]>([])
  const [outdoorEvents, setOutdoorEvents] = useState<OutdoorEvent[]>([])
  const [documents, setDocuments] = useState<ResidentDocument[]>([])
  const [biometrics, setBiometrics] = useState<ResidentBiometricStatus | null>(null)
  const [caseCategory, setCaseCategory] = useState<ResidentCaseRecord['category']>('investigation')
  const [documentType, setDocumentType] = useState<ResidentDocument['documentType']>('identification')
  const [faceDescriptor, setFaceDescriptor] = useState<number[] | null>(null)
  const [facePortrait, setFacePortrait] = useState<File | null>(null)
  const [facePortraitUploaded, setFacePortraitUploaded] = useState(false)
  const [profilePhotoUrl, setProfilePhotoUrl] = useState('')
  const [faceConsent, setFaceConsent] = useState(false)
  const [qrPayload, setQrPayload] = useState('')
  const [selectedRoomId, setSelectedRoomId] = useState('')
  const [otherDetail, setOtherDetail] = useState('')

  useEffect(() => {
    let active = true

    async function initialize() {
      try {
        const restoredSession = await restoreAuthSession()

        if (!active) {
          return
        }

        if (!restoredSession) {
          window.location.replace('/mis/login')
          return
        }

        if (restoredSession.context !== 'mis') {
          window.location.replace(`/${restoredSession.context}`)
          return
        }

        const grantedPermissions = await getStaffPermissions()
        if (!grantedPermissions.includes('residents.view')) {
          setPageState('forbidden')
          return
        }

        if (!residentId) {
          setPageError('The resident profile link is invalid.')
          setPageState('error')
          return
        }

        const profile = await getResident(residentId)

        if (active) {
          setSession(restoredSession)
          setPermissions(grantedPermissions)
          setResident(profile)
          setPageState('ready')
        }
      } catch (error) {
        if (active) {
          setPageError(error instanceof Error ? error.message : 'Resident profile could not be loaded.')
          setPageState('error')
        }
      }
    }

    void initialize()
    return () => {
      active = false
    }
  }, [residentId])

  const activeResidentId = resident?.id ?? ''

  useEffect(() => {
    if (!activeResidentId) return
    const residentKey = activeResidentId
    let active = true

    async function loadProfilePhoto() {
      try {
        const residentDocuments = await getResidentDocuments(residentKey)
        const photo = residentDocuments.find(
          (document) => document.documentType === 'profile_photo' && document.fileAvailable !== false,
        )
        if (photo) {
          const url = await getResidentDocumentDownloadUrl(photo.id, true)
          if (active) setProfilePhotoUrl(url)
        } else if (active) {
          setProfilePhotoUrl('')
        }
      } catch (error) {
        if (active) {
          setTabError(error instanceof Error ? error.message : 'The resident profile photo could not be loaded.')
        }
      }
    }

    void loadProfilePhoto()
    return () => {
      active = false
    }
  }, [activeResidentId])

  useEffect(
    () => () => {
      if (profilePhotoUrl.startsWith('blob:')) URL.revokeObjectURL(profilePhotoUrl)
    },
    [profilePhotoUrl],
  )

  useEffect(() => {
    const activeResidentId = resident?.id
    const activeSession = session

    if (!activeResidentId || !activeSession) {
      return
    }

    let active = true
    const canManage = permissions.includes('residents.manage')
    const canViewHealth = permissions.includes('health.view')
    const canViewRooms = permissions.includes('rooms.view')
    const canViewOutdoor = permissions.includes('outdoor.view')

    async function loadTab(residentKey: string) {
      try {
        if (activeTab === 'case' && canManage) {
          const [records, residentRelatives] = await Promise.all([
            getResidentCaseRecords(residentKey),
            getResidentRelatives(residentKey),
          ])
          if (active) {
            setCaseRecords(records)
            setRelatives(residentRelatives)
          }
        } else if (activeTab === 'health' && canViewHealth) {
          const [assessments, residentPrescriptions] = await Promise.all([
            getResidentHealthAssessments(residentKey),
            getResidentPrescriptions(residentKey),
          ])
          if (active) {
            setHealthAssessments(assessments)
            setPrescriptions(residentPrescriptions)
          }
        } else if (activeTab === 'room' && canViewRooms) {
          const [assignments, availableRooms] = await Promise.all([
            getResidentRoomHistory(residentKey),
            listRooms(),
          ])
          if (active) {
            setRoomHistory(assignments)
            setRooms(availableRooms)
          }
        } else if (activeTab === 'outdoor' && canViewOutdoor) {
          const events = await getResidentOutdoorHistory(residentKey)
          if (active) {
            setOutdoorEvents(events)
          }
        } else if (activeTab === 'documents') {
          const residentDocuments = await getResidentDocuments(residentKey)
          if (active) {
            setDocuments(residentDocuments)
          }
        } else if (activeTab === 'biometrics' && canManage) {
          const status = await getResidentBiometricStatus(residentKey)
          if (active) {
            setBiometrics(status)
          }
        }
      } catch (error) {
        if (active) {
          setTabError(error instanceof Error ? error.message : 'This profile section could not be loaded.')
        }
      }
    }

    void loadTab(activeResidentId)
    return () => {
      active = false
    }
  }, [activeTab, permissions, resident, session])

  function selectTab(tab: ProfileTab) {
    setTabError('')
    setNotice('')
    setActiveTab(tab)
  }

  const canManageResidentRecords = permissions.includes('residents.manage')
  const canManageHealth = permissions.includes('health.manage')
  const canViewHealth = permissions.includes('health.view')
  const canViewRooms = permissions.includes('rooms.view')
  const canViewOutdoor = permissions.includes('outdoor.view')
  const visibleTabs = tabLabels.filter((tab) => {
    if (tab.key === 'case' || tab.key === 'biometrics') {
      return canManageResidentRecords
    }
    if (tab.key === 'health') {
      return canViewHealth
    }
    if (tab.key === 'room') return canViewRooms
    if (tab.key === 'outdoor') return canViewOutdoor
    return true
  })

  async function handleSignOut() {
    try {
      await signOut()
      window.location.replace('/mis/login')
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'We could not end your session.')
    }
  }

  async function handleCreateCaseRecord(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!resident) return
    const form = event.currentTarget
    const formData = new FormData(form)
    setIsSaving(true)
    setTabError('')

    try {
      const record = await createResidentCaseRecord(resident.id, {
        category: caseCategory,
        categoryOtherDetail: caseCategory === 'other' ? otherDetail.trim() : null,
        details: String(formData.get('details') ?? ''),
        outcome: String(formData.get('outcome') ?? '').trim() || null,
      })
      setCaseRecords((current) => [record, ...current])
      form.reset()
      setOtherDetail('')
      setNotice('Case record saved.')
    } catch (error) {
      setTabError(error instanceof Error ? error.message : 'The case record could not be saved.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleCreateRelative(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!resident) return
    const form = event.currentTarget
    const formData = new FormData(form)
    setIsSaving(true)
    setTabError('')

    try {
      const relative = await createResidentRelative(resident.id, {
        fullName: String(formData.get('fullName') ?? ''),
        relationship: String(formData.get('relationship') ?? ''),
        contactNumber: String(formData.get('contactNumber') ?? '').trim() || null,
        address: String(formData.get('address') ?? '').trim() || null,
        isEmergencyContact: formData.get('isEmergencyContact') === 'on',
        notes: String(formData.get('notes') ?? '').trim() || null,
      })
      setRelatives((current) => [...current, relative])
      form.reset()
      setNotice('Relative record saved.')
    } catch (error) {
      setTabError(error instanceof Error ? error.message : 'The relative record could not be saved.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleCreateHealthAssessment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!resident) return
    const form = event.currentTarget
    const formData = new FormData(form)
    const assessmentNotes = String(formData.get('assessmentNotes') ?? '').trim()
    const requiredTextFields = [
      ['Blood pressure', String(formData.get('bloodPressure') ?? '').trim()],
      ['Medical history', String(formData.get('medicalHistory') ?? '').trim()],
      ['Allergies', String(formData.get('allergies') ?? '').trim()],
      ['Current medications', String(formData.get('currentMedications') ?? '').trim()],
      ['Mobility notes', String(formData.get('mobilityNotes') ?? '').trim()],
      ['Assessment notes', assessmentNotes],
    ]
    const missingField = requiredTextFields.find(([, value]) => value.length < 2)

    if (missingField) {
      setTabError(`Complete ${missingField[0].toLowerCase()}. Enter "None" when there is nothing to report.`)
      return
    }

    setIsSaving(true)
    setTabError('')

    try {
      await createResidentHealthAssessment(resident.id, {
        bloodPressure: String(formData.get('bloodPressure') ?? '').trim(),
        temperatureC: Number(formData.get('temperatureC')),
        pulseBpm: Number(formData.get('pulseBpm')),
        oxygenSaturation: Number(formData.get('oxygenSaturation')),
        medicalHistory: String(formData.get('medicalHistory') ?? ''),
        allergies: String(formData.get('allergies') ?? ''),
        currentMedications: String(formData.get('currentMedications') ?? ''),
        mobilityNotes: String(formData.get('mobilityNotes') ?? ''),
        assessmentNotes,
      })
      setHealthAssessments(await getResidentHealthAssessments(resident.id))
      form.reset()
      setNotice('Health assessment saved.')
    } catch (error) {
      setTabError(error instanceof Error ? error.message : 'The health assessment could not be saved.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleCreatePrescription(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!resident) return
    const form = event.currentTarget
    const formData = new FormData(form)
    setIsSaving(true)
    setTabError('')

    try {
      const prescription = await createResidentPrescription(resident.id, {
        medicationName: String(formData.get('medicationName') ?? ''),
        dosage: String(formData.get('dosage') ?? ''),
        frequency: String(formData.get('frequency') ?? ''),
        instructions: String(formData.get('instructions') ?? ''),
        startsOn: String(formData.get('startsOn') ?? ''),
        endsOn: String(formData.get('endsOn') ?? '') || null,
      })
      setPrescriptions((current) => [prescription, ...current])
      form.reset()
      setNotice('Prescription added.')
    } catch (error) {
      setTabError(error instanceof Error ? error.message : 'The prescription could not be saved.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleAssignRoom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!resident || !selectedRoomId) return
    setIsSaving(true)
    setTabError('')

    try {
      await assignResidentRoom(resident.id, selectedRoomId)
      setRoomHistory(await getResidentRoomHistory(resident.id))
      setSelectedRoomId('')
      setNotice('Room assignment saved.')
    } catch (error) {
      setTabError(error instanceof Error ? error.message : 'The room assignment could not be saved.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleOutdoorEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!resident) return
    const form = event.currentTarget
    const formData = new FormData(form)
    setIsSaving(true)
    setTabError('')

    try {
      const newEvent = await recordResidentOutdoorEvent(resident.id, {
        eventType: String(formData.get('eventType')) as OutdoorEvent['eventType'],
        notes: String(formData.get('notes') ?? '').trim() || null,
      })
      setOutdoorEvents((current) => [newEvent, ...current])
      form.reset()
      setNotice('Outdoor activity recorded.')
    } catch (error) {
      setTabError(error instanceof Error ? error.message : 'The outdoor activity could not be saved.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleUploadDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!resident) return
    const form = event.currentTarget
    const formData = new FormData(form)
    const file = formData.get('file')
    if (!(file instanceof File) || file.size === 0) {
      setTabError('Choose a file to upload.')
      return
    }
    setIsSaving(true)
    setTabError('')

    try {
      const document = await uploadResidentDocument(resident.id, {
        file,
        documentType,
        otherDetail: documentType === 'other' ? otherDetail.trim() : null,
      })
      setDocuments((current) => [document, ...current])
      form.reset()
      setOtherDetail('')
      setNotice('File uploaded to private Cloudinary storage.')
    } catch (error) {
      setTabError(error instanceof Error ? error.message : 'The document could not be uploaded.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDownload(document: ResidentDocument) {
    setTabError('')

    try {
      const url = await getResidentDocumentDownloadUrl(
        document.id,
        document.documentType === 'profile_photo',
      )
      window.open(url, '_blank', 'noopener,noreferrer')
    } catch (error) {
      setTabError(error instanceof Error ? error.message : 'The document could not be opened.')
    }
  }

  async function handleEnrollFace() {
    if (!resident || !faceDescriptor || !facePortrait || !faceConsent) {
      setTabError('Capture a face descriptor and portrait, then record consent before continuing.')
      return
    }
    setIsSaving(true)
    setTabError('')

    try {
      if (!facePortraitUploaded) {
        await uploadResidentDocument(resident.id, {
          file: facePortrait,
          documentType: 'profile_photo',
          otherDetail: null,
        })
        setFacePortraitUploaded(true)
        setProfilePhotoUrl(URL.createObjectURL(facePortrait))
      }
      await enrollResidentFace(resident.id, faceDescriptor, residentFaceModelVersion)
      setBiometrics(await getResidentBiometricStatus(resident.id))
      setFaceDescriptor(null)
      setFaceConsent(false)
      setNotice('Facial descriptor registered and portrait saved to the resident profile.')
    } catch (error) {
      setTabError(error instanceof Error ? error.message : 'Facial registration could not be saved.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleIssueQr() {
    if (!resident) return
    setIsSaving(true)
    setTabError('')

    try {
      const credential = await issueResidentQrCredential(resident.id)
      setQrPayload(credential.qrPayload)
      setBiometrics(await getResidentBiometricStatus(resident.id))
      setNotice(credential.notice)
    } catch (error) {
      setTabError(error instanceof Error ? error.message : 'The QR wristband could not be issued.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleDischarge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!resident) return
    const reason = String(new FormData(event.currentTarget).get('reason') ?? '')
    setIsSaving(true)
    setTabError('')

    try {
      await dischargeResident(resident.id, reason)
      setResident({ ...resident, status: 'discharged', dischargeReason: reason, dischargedAt: new Date().toISOString() })
      setNotice('Resident marked as discharged. The profile and history remain available.')
    } catch (error) {
      setTabError(error instanceof Error ? error.message : 'The resident could not be discharged.')
    } finally {
      setIsSaving(false)
    }
  }

  if (pageState === 'loading') {
    return <MisPageLoading activeItem="residents" breadcrumbs={['Business Operations', 'Resident Management', 'Residents']} label="Loading resident profile" onSignOut={() => void handleSignOut()} session={session} />
  }

  if (pageState !== 'ready' || !resident || !session) {
    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4 py-10">
        <section className="w-full max-w-md rounded-3xl border border-rose-200 bg-white p-8 shadow-xl">
          <h1 className="font-display text-3xl text-wine-950">
            {pageState === 'forbidden' ? 'Resident profile access restricted' : 'Resident profile unavailable'}
          </h1>
          <p aria-live="polite" className="mt-3 text-sm leading-6 text-stone-600" role="alert">
            {pageState === 'forbidden'
              ? 'Your assigned permissions do not include resident-profile access.'
              : pageError}
          </p>
          <a className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl bg-wine-900 px-4 font-semibold text-white" href="/mis/residents/list">
            <ArrowLeft aria-hidden="true" size={17} />
            Return to residents
          </a>
        </section>
      </main>
    )
  }

  const age = calculateAge(resident.birthDate, resident.estimatedAge)
  const currentRoom = roomHistory.find((assignment) => assignment.releasedAt === null)

  return (
    <>
      <MisLayout
        activeItem="residents"
        breadcrumbs={['Business Operations', 'Resident Management', 'Residents', resident.residentNumber]}
        onSignOut={() => void handleSignOut()}
        session={session}
      >
        <section className="space-y-5">
          <a className="inline-flex items-center gap-2 text-sm font-semibold text-wine-900" href="/mis/residents/list">
            <ArrowLeft aria-hidden="true" size={16} />
            Back to residents
          </a>
          <div className="flex flex-wrap items-start justify-between gap-5 rounded-lg border border-[#f1dddd] bg-white p-5">
            <div className="flex items-center gap-4">
              {profilePhotoUrl ? (
                <img
                  alt={`Profile portrait of ${resident.fullName}`}
                  className="h-16 w-16 rounded-full object-cover"
                  onError={() => setProfilePhotoUrl('')}
                  src={profilePhotoUrl}
                />
              ) : (
                <div className="grid h-16 w-16 place-items-center rounded-full bg-[#f7e8ee] text-wine-900">
                  <UserRound aria-hidden="true" size={30} />
                </div>
              )}
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#9b1850]">
                  {resident.residentNumber}
                </p>
                <h1 className="mt-1 text-2xl font-bold text-ink">{resident.fullName}</h1>
                <p className="mt-1 text-sm text-stone-600">
                  {age === null
                    ? 'Age not recorded'
                    : `${resident.estimatedAge !== null || resident.birthDateEstimated ? '~' : ''}${age} years`}
                  {' · '}
                  {resident.sex === 'unknown' ? 'Sex not recorded' : resident.sex}
                </p>
              </div>
            </div>
            <span className={`rounded-full px-3 py-1 text-xs font-bold ${resident.status === 'active' ? 'bg-emerald-50 text-emerald-800' : 'bg-stone-100 text-stone-700'}`}>
              {resident.status}
            </span>
          </div>

          <div className="overflow-x-auto border-b border-[#ead6dc]">
            <div aria-label="Resident profile sections" className="flex min-w-max gap-5" role="tablist">
              {visibleTabs.map((tab) => (
                <button
                  aria-selected={activeTab === tab.key}
                  className={`border-b-2 px-1 py-3 text-sm font-semibold ${activeTab === tab.key ? 'border-[#78002f] text-[#78002f]' : 'border-transparent text-stone-500 hover:text-stone-800'}`}
                  key={tab.key}
                  onClick={() => selectTab(tab.key)}
                  role="tab"
                  type="button"
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {(tabError || notice) && (
            <p
              aria-live="polite"
              className={`rounded-lg px-4 py-3 text-sm ${tabError ? 'bg-red-50 text-red-800' : 'bg-emerald-50 text-emerald-900'}`}
              role={tabError ? 'alert' : 'status'}
            >
              {tabError || notice}
            </p>
          )}

          {activeTab === 'overview' && (
            <div className="grid gap-5 lg:grid-cols-[minmax(0,1.3fr)_minmax(18rem,0.7fr)]">
              <section className="rounded-lg border border-[#f1dddd] bg-white p-5">
                <h2 className="font-bold text-ink">Personal information</h2>
                <dl className="mt-4 grid gap-4 sm:grid-cols-2">
                  <Info
                    label={resident.birthDate ? 'Birth date' : 'Estimated age'}
                    value={
                      resident.birthDate
                        ? `${resident.birthDateEstimated ? 'Estimated · ' : ''}${displayDate(resident.birthDate)}`
                        : resident.estimatedAge !== null
                          ? `~${resident.estimatedAge} years`
                          : 'Not recorded'
                    }
                  />
                  <Info label="Birthplace" value={resident.birthplace || 'Not recorded'} />
                  <Info label="Name status" value={resident.nameStatus.replaceAll('_', ' ')} />
                  <Info label="Case type" value={resident.caseType === 'other' ? resident.otherCaseTypeDetail ?? 'Other' : resident.caseType.replaceAll('_', ' ')} />
                  <Info label="Care level" value={resident.careLevel.replaceAll('_', ' ')} />
                  <Info label="Admission date" value={displayDate(resident.admissionDate)} />
                  <Info label="Contact number" value={resident.contactNumber || 'Not recorded'} />
                  <Info label="Home address" value={resident.homeAddress || 'Not recorded'} />
                  <Info label="Emergency contact" value={resident.emergencyContactName || 'Not recorded'} />
                  <Info label="Relationship" value={resident.emergencyContactRelationship || 'Not recorded'} />
                  <Info label="Emergency number" value={resident.emergencyContactNumber || 'Not recorded'} />
                  {resident.status === 'discharged' && (
                    <Info label="Discharge reason" value={resident.dischargeReason || 'Not recorded'} />
                  )}
                </dl>
              </section>
              <section className="rounded-lg border border-[#f1dddd] bg-white p-5">
                <h2 className="font-bold text-ink">Current placement</h2>
                <p className="mt-3 text-sm text-stone-600">
                  {currentRoom
                    ? `${currentRoom.roomCode} · ${currentRoom.location}`
                    : 'No current room assignment'}
                </p>
                {canManageResidentRecords && resident.status === 'active' && (
                  <button
                    className="mt-5 min-h-10 rounded-md border border-[#dfcccc] px-3 text-sm font-semibold text-stone-700"
                    onClick={() => selectTab('room')}
                    type="button"
                  >
                    Manage room history
                  </button>
                )}
              </section>
              {canManageResidentRecords && resident.status === 'active' && (
                <section className="rounded-lg border border-red-200 bg-white p-5 lg:col-span-2">
                  <h2 className="font-bold text-ink">Discharge resident</h2>
                  <p className="mt-1 text-sm text-stone-600">Discharge preserves the profile and all history; it does not delete records.</p>
                  <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(event) => void handleDischarge(event)}>
                    <label className="grid min-w-[min(100%,24rem)] flex-1 gap-2 text-sm font-semibold text-ink">
                      Discharge reason
                      <input className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal" maxLength={2000} minLength={2} name="reason" required />
                    </label>
                    <button className="min-h-11 rounded-md bg-red-800 px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={isSaving} type="submit">
                      {isSaving ? 'Saving…' : 'Discharge'}
                    </button>
                  </form>
                </section>
              )}
            </div>
          )}

          {activeTab === 'case' && canManageResidentRecords && (
            <div className="grid gap-5 xl:grid-cols-2">
              <section className="rounded-lg border border-[#f1dddd] bg-white p-5">
                <h2 className="font-bold text-ink">Case history</h2>
                <div className="mt-4 space-y-3">
                  {caseRecords.length === 0 ? (
                    <p className="text-sm text-stone-600">No case records yet.</p>
                  ) : caseRecords.map((record) => (
                    <article className="rounded-lg border border-stone-200 p-4" key={record.id}>
                      <p className="text-xs font-semibold uppercase text-[#9b1850]">
                        {record.category === 'other' ? record.categoryOtherDetail : record.category.replaceAll('_', ' ')}
                        {' · '}{displayDateTime(record.recordedAt)}
                      </p>
                      <p className="mt-2 whitespace-pre-wrap text-sm text-stone-700">{record.details}</p>
                      {record.outcome && <p className="mt-2 text-sm text-stone-600">Outcome: {record.outcome}</p>}
                    </article>
                  ))}
                </div>
                {canManageHealth && resident.status === 'active' && (
                  <form className="mt-5 grid gap-3 border-t border-stone-100 pt-4" onSubmit={(event) => void handleCreateCaseRecord(event)}>
                    <h3 className="text-sm font-bold text-ink">Add case record</h3>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Record type
                      <select className="min-h-10 rounded-md border border-stone-300 bg-white px-3 font-normal" onChange={(event) => setCaseCategory(event.currentTarget.value as ResidentCaseRecord['category'])} value={caseCategory}>
                        {caseCategories.map((category) => <option key={category.key} value={category.key}>{category.label}</option>)}
                      </select>
                    </label>
                    {caseCategory === 'other' && (
                      <label className="grid gap-2 text-sm font-semibold text-ink">
                        Specify record type
                        <input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" maxLength={160} minLength={2} onChange={(event) => setOtherDetail(event.currentTarget.value)} required value={otherDetail} />
                      </label>
                    )}
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Details
                      <textarea className="min-h-24 rounded-md border border-stone-300 px-3 py-2 font-normal" maxLength={4000} minLength={2} name="details" required />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Outcome or follow-up
                      <textarea className="min-h-16 rounded-md border border-stone-300 px-3 py-2 font-normal" maxLength={1000} name="outcome" />
                    </label>
                    <button className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={isSaving} type="submit">
                      <Plus aria-hidden="true" size={16} /> Add record
                    </button>
                  </form>
                )}
              </section>
              <section className="rounded-lg border border-[#f1dddd] bg-white p-5">
                <h2 className="font-bold text-ink">Relatives and emergency contacts</h2>
                <div className="mt-4 space-y-3">
                  {relatives.length === 0 ? <p className="text-sm text-stone-600">No relative records yet.</p> : relatives.map((relative) => (
                    <article className="rounded-lg border border-stone-200 p-4" key={relative.id}>
                      <p className="font-semibold text-ink">{relative.fullName}</p>
                      <p className="mt-1 text-sm text-stone-600">{relative.relationship}{relative.isEmergencyContact ? ' · Emergency contact' : ''}</p>
                      <p className="mt-1 text-sm text-stone-600">{relative.contactNumber || 'No number recorded'}</p>
                      {relative.address && <p className="mt-1 text-sm text-stone-600">{relative.address}</p>}
                    </article>
                  ))}
                </div>
                {canManageHealth && resident.status === 'active' && (
                  <form className="mt-5 grid gap-3 border-t border-stone-100 pt-4 sm:grid-cols-2" onSubmit={(event) => void handleCreateRelative(event)}>
                    <h3 className="text-sm font-bold text-ink sm:col-span-2">Add relative</h3>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Full name
                      <input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" maxLength={160} minLength={2} name="fullName" required />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Relationship
                      <input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" maxLength={120} minLength={2} name="relationship" required />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Contact number
                      <input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" maxLength={40} name="contactNumber" />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Address
                      <input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" maxLength={500} name="address" />
                    </label>
                    <label className="flex items-center gap-2 text-sm text-stone-700 sm:col-span-2">
                      <input name="isEmergencyContact" type="checkbox" />
                      Mark as an emergency contact
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink sm:col-span-2">
                      Notes
                      <textarea className="min-h-16 rounded-md border border-stone-300 px-3 py-2 font-normal" maxLength={1000} name="notes" />
                    </label>
                    <button className="min-h-10 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white disabled:opacity-60 sm:col-span-2" disabled={isSaving} type="submit">Add relative</button>
                  </form>
                )}
              </section>
            </div>
          )}

          {activeTab === 'health' && canViewHealth && (
            <div className="grid gap-5 xl:grid-cols-2">
              <section className="rounded-lg border border-[#f1dddd] bg-white p-5">
                <h2 className="font-bold text-ink">Health assessment history</h2>
                <div className="mt-4 space-y-3">
                  {healthAssessments.length === 0 ? <p className="text-sm text-stone-600">No health assessments yet.</p> : healthAssessments.map((assessment) => <HealthCard assessment={assessment} key={assessment.id} />)}
                </div>
                {resident.status === 'active' && (
                  <form className="mt-5 grid gap-3 border-t border-stone-100 pt-4 sm:grid-cols-2" onSubmit={(event) => void handleCreateHealthAssessment(event)}>
                    <h3 className="text-sm font-bold text-ink sm:col-span-2">Record nurse assessment</h3>
                    <p className="text-xs text-stone-600 sm:col-span-2">All assessment fields are required. Enter “None” when there is no history, allergy, medication, or mobility note to record.</p>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Blood pressure<input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" maxLength={20} minLength={2} name="bloodPressure" required /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Temperature °C<input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" max={45} min={25} name="temperatureC" required step="0.1" type="number" /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Pulse bpm<input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" max={250} min={20} name="pulseBpm" required type="number" /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Oxygen saturation %<input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" max={100} min={50} name="oxygenSaturation" required type="number" /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Medical history<textarea className="min-h-20 rounded-md border border-stone-300 px-3 py-2 font-normal" maxLength={4000} minLength={2} name="medicalHistory" required /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Allergies<textarea className="min-h-20 rounded-md border border-stone-300 px-3 py-2 font-normal" maxLength={2000} minLength={2} name="allergies" required /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Current medications<textarea className="min-h-20 rounded-md border border-stone-300 px-3 py-2 font-normal" maxLength={2000} minLength={2} name="currentMedications" required /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Mobility notes<textarea className="min-h-20 rounded-md border border-stone-300 px-3 py-2 font-normal" maxLength={2000} minLength={2} name="mobilityNotes" required /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink sm:col-span-2">Assessment notes<textarea className="min-h-24 rounded-md border border-stone-300 px-3 py-2 font-normal" maxLength={4000} minLength={2} name="assessmentNotes" required /></label>
                    <button className="min-h-10 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white disabled:opacity-60 sm:col-span-2" disabled={isSaving} type="submit">Save assessment</button>
                  </form>
                )}
              </section>
              <section className="rounded-lg border border-[#f1dddd] bg-white p-5">
                <h2 className="font-bold text-ink">Prescriptions</h2>
                <div className="mt-4 space-y-3">
                  {prescriptions.length === 0 ? <p className="text-sm text-stone-600">No prescriptions recorded.</p> : prescriptions.map((prescription) => <PrescriptionCard key={prescription.id} prescription={prescription} />)}
                </div>
                {resident.status === 'active' && (
                  <form className="mt-5 grid gap-3 border-t border-stone-100 pt-4 sm:grid-cols-2" onSubmit={(event) => void handleCreatePrescription(event)}>
                    <h3 className="text-sm font-bold text-ink sm:col-span-2">Add prescription</h3>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Medication<input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" maxLength={160} minLength={2} name="medicationName" required /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Dosage<input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" maxLength={120} name="dosage" required /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Frequency<input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" maxLength={120} name="frequency" required /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Starts on<input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" name="startsOn" required type="date" /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">Ends on<input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" name="endsOn" type="date" /></label>
                    <label className="grid gap-2 text-sm font-semibold text-ink sm:col-span-2">Instructions<textarea className="min-h-20 rounded-md border border-stone-300 px-3 py-2 font-normal" maxLength={2000} name="instructions" /></label>
                    <button className="min-h-10 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white disabled:opacity-60 sm:col-span-2" disabled={isSaving} type="submit">Add prescription</button>
                  </form>
                )}
              </section>
            </div>
          )}

          {activeTab === 'room' && canViewRooms && (
            <section className="rounded-lg border border-[#f1dddd] bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-bold text-ink">Room assignment history</h2>
                  <p className="mt-1 text-sm text-stone-600">Room moves preserve each prior assignment.</p>
                </div>
                {canManageResidentRecords && resident.status === 'active' && (
                  <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void handleAssignRoom(event)}>
                    <label className="grid gap-1 text-xs font-semibold text-ink">
                      Assign to room
                      <select className="min-h-10 rounded-md border border-stone-300 bg-white px-3 text-sm font-normal" onChange={(event) => setSelectedRoomId(event.currentTarget.value)} value={selectedRoomId}>
                        <option value="">Choose room</option>
                        {rooms.filter((room) => room.active && room.available > 0 && (room.residentSex === 'any' || room.residentSex === resident.sex)).map((room) => <option key={room.id} value={room.id}>{room.roomCode} · {room.available} bed(s)</option>)}
                      </select>
                    </label>
                    <button className="min-h-10 rounded-md bg-[#78002f] px-3 text-sm font-semibold text-white disabled:opacity-60" disabled={isSaving || !selectedRoomId} type="submit">Assign</button>
                  </form>
                )}
              </div>
              <div className="mt-5 overflow-x-auto">
                <table className="w-full min-w-[640px] text-left text-sm">
                  <thead className="bg-[#fff9f9] text-xs text-stone-600"><tr><th className="px-3 py-3">Room</th><th className="px-3 py-3">Location</th><th className="px-3 py-3">Assigned</th><th className="px-3 py-3">Released</th></tr></thead>
                  <tbody className="divide-y divide-[#f2e3e3]">
                    {roomHistory.map((assignment) => <tr key={assignment.id}><td className="px-3 py-3 font-semibold">{assignment.roomCode}</td><td className="px-3 py-3">{assignment.location}</td><td className="px-3 py-3">{displayDateTime(assignment.assignedAt)}</td><td className="px-3 py-3">{assignment.releasedAt ? displayDateTime(assignment.releasedAt) : 'Current'}</td></tr>)}
                    {roomHistory.length === 0 && <tr><td className="px-3 py-5 text-stone-600" colSpan={4}>No room assignments recorded.</td></tr>}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {activeTab === 'outdoor' && canViewOutdoor && (
            <section className="rounded-lg border border-[#f1dddd] bg-white p-5">
              <h2 className="font-bold text-ink">Outdoor activity history</h2>
              {session.staff.roleKey === 'admin' && resident.status === 'active' && (
                <form className="mt-4 flex flex-wrap items-end gap-3" onSubmit={(event) => void handleOutdoorEvent(event)}>
                  <label className="grid gap-2 text-sm font-semibold text-ink">Event<select className="min-h-10 rounded-md border border-stone-300 bg-white px-3 font-normal" name="eventType"><option value="out">Checked out</option><option value="in">Returned</option></select></label>
                  <label className="grid min-w-48 flex-1 gap-2 text-sm font-semibold text-ink">Notes<input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" maxLength={500} name="notes" /></label>
                  <button className="min-h-10 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white" disabled={isSaving} type="submit">Record activity</button>
                </form>
              )}
              <div className="mt-4 divide-y divide-stone-100">
                {outdoorEvents.map((event) => <div className="flex flex-wrap justify-between gap-3 py-3" key={event.id}><p className="font-semibold capitalize text-ink">{event.eventType === 'out' ? 'Checked out' : 'Returned'}</p><p className="text-sm text-stone-600">{displayDateTime(event.occurredAt)}{event.notes ? ` · ${event.notes}` : ''}</p></div>)}
                {outdoorEvents.length === 0 && <p className="py-4 text-sm text-stone-600">No outdoor activity recorded.</p>}
              </div>
            </section>
          )}

          {activeTab === 'documents' && (
            <section className="rounded-lg border border-[#f1dddd] bg-white p-5">
              <h2 className="font-bold text-ink">Resident documents</h2>
              <p className="mt-1 text-sm text-stone-600">Files are stored as private authenticated assets in Cloudinary; PostgreSQL contains file metadata only.</p>
              {canManageResidentRecords && resident.status === 'active' && (
                <form className="mt-4 grid gap-3 sm:grid-cols-2" onSubmit={(event) => void handleUploadDocument(event)}>
                  <label className="grid gap-2 text-sm font-semibold text-ink">Document type<select className="min-h-10 rounded-md border border-stone-300 bg-white px-3 font-normal" onChange={(event) => setDocumentType(event.currentTarget.value as ResidentDocument['documentType'])} value={documentType}>{documentTypes.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}</select></label>
                  <label className="grid gap-2 text-sm font-semibold text-ink">File (JPEG, PNG, WebP or PDF; 10 MB max)<input className="min-h-10 rounded-md border border-stone-300 px-3 py-2 font-normal" accept="image/jpeg,image/png,image/webp,application/pdf" name="file" required type="file" /></label>
                  {documentType === 'other' && <label className="grid gap-2 text-sm font-semibold text-ink sm:col-span-2">Specify document type<input className="min-h-10 rounded-md border border-stone-300 px-3 font-normal" maxLength={160} minLength={2} onChange={(event) => setOtherDetail(event.currentTarget.value)} required value={otherDetail} /></label>}
                  <button className="min-h-10 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white disabled:opacity-60 sm:col-span-2" disabled={isSaving} type="submit">{isSaving ? 'Uploading…' : 'Upload private file'}</button>
                </form>
              )}
              <div className="mt-5 divide-y divide-stone-100">
                {documents.some((document) => document.fileAvailable === null) && (
                  <p className="py-3 text-sm text-amber-800" role="status">
                    Cloudinary availability could not be verified. You can still try opening the file.
                  </p>
                )}
                {documents.map((document) => (
                  <div
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                    key={document.id}
                  >
                    <div>
                      <p className="font-semibold text-ink">{document.fileName}</p>
                      <p className="mt-1 text-xs text-stone-600">
                        {document.documentType === 'other'
                          ? document.otherDetail
                          : document.documentType.replaceAll('_', ' ')}{' '}
                        · {Math.ceil(document.fileSizeBytes / 1024)} KB ·{' '}
                        {displayDateTime(document.uploadedAt)}
                      </p>
                    </div>
                    <button
                      className="min-h-9 rounded-md border border-[#dfcccc] px-3 text-sm font-semibold text-stone-700"
                      onClick={() => void handleDownload(document)}
                      type="button"
                    >
                      Open
                    </button>
                  </div>
                ))}
                {documents.length === 0 && <p className="py-4 text-sm text-stone-600">No available documents.</p>}
              </div>
            </section>
          )}

          {activeTab === 'biometrics' && canManageResidentRecords && (
            <div className="grid gap-5 lg:grid-cols-2">
              <section className="rounded-lg border border-[#f1dddd] bg-white p-5">
                <h2 className="font-bold text-ink">Facial registration</h2>
                <p className="mt-2 text-sm text-stone-600">
                  {biometrics?.faceEnrolled
                    ? `Registered ${biometrics.faceRegisteredAt ? displayDateTime(biometrics.faceRegisteredAt) : ''} · ${biometrics.faceModelVersion}`
                    : 'No facial descriptor is registered.'}
                </p>
                {resident.status === 'active' && (
                  <div className="mt-4 space-y-4">
                    <label className="flex items-start gap-3 text-sm leading-6 text-stone-700">
                      <input checked={faceConsent} className="mt-1" onChange={(event) => setFaceConsent(event.currentTarget.checked)} type="checkbox" />
                      <span>The resident or authorized representative consents to an encrypted facial descriptor for identification and a cropped portrait as a private profile photo. Face processing occurs in this browser.</span>
                    </label>
                    <FaceCapture
                      disabled={!faceConsent || isSaving}
                      onDescriptor={setFaceDescriptor}
                      onPortrait={(portrait) => {
                        setFacePortrait(portrait)
                        setFacePortraitUploaded(false)
                      }}
                    />
                    <button className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white disabled:opacity-60" disabled={isSaving || !faceDescriptor || !faceConsent} onClick={() => void handleEnrollFace()} type="button">
                      {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />}
                      {isSaving ? 'Uploading portrait and registering face…' : 'Register facial descriptor'}
                    </button>
                  </div>
                )}
              </section>
              <section className="rounded-lg border border-[#f1dddd] bg-white p-5">
                <h2 className="font-bold text-ink">QR wristband</h2>
                <p className="mt-2 text-sm text-stone-600">
                  {biometrics?.qrIssued ? `Credential issued ${biometrics.qrIssuedAt ? displayDateTime(biometrics.qrIssuedAt) : ''}.` : 'No QR credential is currently active.'}
                </p>
                {resident.status === 'active' && (
                  <div className="mt-4 space-y-4">
                    <p className="text-sm leading-6 text-stone-600">The QR contains only a random opaque credential. Reissuing it invalidates the previously printed wristband.</p>
                    <button className="min-h-10 rounded-md border border-[#dfcccc] px-4 text-sm font-semibold text-stone-700 disabled:opacity-60" disabled={isSaving} onClick={() => void handleIssueQr()} type="button">{biometrics?.qrIssued ? 'Reissue QR wristband' : 'Issue QR wristband'}</button>
                    {qrPayload && <div className="space-y-2"><QrCodeDisplay payload={qrPayload} residentLabel={resident.residentNumber} /><p className="text-xs text-amber-900">Shown once only. Download or print the code now and store it securely.</p></div>}
                  </div>
                )}
              </section>
            </div>
          )}
        </section>
      </MisLayout>
    </>
  )
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-stone-500">{label}</dt>
      <dd className="mt-1 whitespace-pre-wrap text-sm text-ink">{value}</dd>
    </div>
  )
}

function HealthCard({ assessment }: { assessment: HealthAssessment }) {
  return (
    <article className="rounded-lg border border-stone-200 p-4">
      <p className="text-xs font-semibold uppercase text-[#9b1850]">{displayDateTime(assessment.assessedAt)}</p>
      <p className="mt-2 text-sm text-stone-700">
        {[
          assessment.bloodPressure && `BP ${assessment.bloodPressure}`,
          assessment.temperatureC !== null && `${assessment.temperatureC} °C`,
          assessment.pulseBpm !== null && `${assessment.pulseBpm} bpm`,
          assessment.oxygenSaturation !== null && `${assessment.oxygenSaturation}% O₂`,
        ].filter(Boolean).join(' · ') || 'No vital signs recorded'}
      </p>
      <p className="mt-2 whitespace-pre-wrap text-sm text-stone-700">{assessment.assessmentNotes}</p>
      <p className="mt-2 text-xs text-stone-600">Allergies: {assessment.allergies || 'None recorded'}</p>
      <p className="mt-1 text-xs text-stone-600">Medications: {assessment.currentMedications || 'None recorded'}</p>
    </article>
  )
}

function PrescriptionCard({ prescription }: { prescription: ResidentPrescription }) {
  return (
    <article className="rounded-lg border border-stone-200 p-4">
      <p className="font-semibold text-ink">{prescription.medicationName}</p>
      <p className="mt-1 text-sm text-stone-600">{prescription.dosage} · {prescription.frequency}</p>
      <p className="mt-1 text-xs text-stone-600">{displayDate(prescription.startsOn)} – {displayDate(prescription.endsOn)}</p>
      {prescription.instructions && <p className="mt-2 text-sm text-stone-700">{prescription.instructions}</p>}
    </article>
  )
}
