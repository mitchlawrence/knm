import { ArrowLeft, Check, ClipboardPlus, LoaderCircle, Pencil, Plus } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { restoreAuthSession, signOut, type AuthSession } from '../../auth/api'
import MisLayout from '../../mis/components/mis-layout'
import MisPageLoading from '../../mis/components/mis-page-loading'
import {
  closeAdmission,
  createAdmission,
  listAdmissions,
  updateAdmission,
  type AdmissionApplication,
  type AdmissionCareLevel,
  type AdmissionCaseType,
  type AdmissionInput,
  type AdmissionNameStatus,
  type AdmissionReferralSource,
  type AdmissionSex,
} from '../admissions-api'
import FaceCapture, { residentFaceModelVersion } from '../components/face-capture'
import QrCodeDisplay from '../components/qr-code-display'
import {
  assignAdmissionRoom,
  completeAdmission,
  enrollAdmissionFace,
  getAdmissionHealth,
  getAdmissionProgress,
  listRooms,
  saveAdmissionHealth,
  uploadAdmissionDocument,
  type AdmissionProgress,
  type HealthAssessment,
  type HealthAssessmentInput,
  type ResidentRoom,
} from '../resident-workflow-api'

const nameStatuses: Array<{ key: AdmissionNameStatus; label: string }> = [
  { key: 'known', label: 'Known name' },
  { key: 'assigned', label: 'Assigned name' },
  { key: 'unknown', label: 'Unknown' },
]

const caseTypes: Array<{ key: AdmissionCaseType; label: string }> = [
  { key: 'abandoned', label: 'Abandoned' },
  { key: 'neglected', label: 'Neglected' },
  { key: 'homeless', label: 'Homeless' },
  { key: 'found_wandering', label: 'Found wandering' },
  { key: 'indigent', label: 'Indigent' },
  { key: 'family_referred', label: 'Family referred' },
  { key: 'other', label: 'Other' },
]

const careLevels: Array<{ key: AdmissionCareLevel; label: string }> = [
  { key: 'independent', label: 'Independent' },
  { key: 'needs_assistance', label: 'Needs assistance' },
  { key: 'wheelchair', label: 'Wheelchair' },
  { key: 'bedridden', label: 'Bedridden' },
]

const sexOptions: Array<{ key: AdmissionSex; label: string }> = [
  { key: 'female', label: 'Female' },
  { key: 'male', label: 'Male' },
]

const referralSources: Array<{ key: AdmissionReferralSource; label: string }> = [
  { key: 'family', label: 'Family' },
  { key: 'barangay', label: 'Barangay' },
  { key: 'police', label: 'Police' },
  { key: 'hospital', label: 'Hospital' },
  { key: 'self', label: 'Self-referred' },
  { key: 'other', label: 'Other' },
]

type PageState = 'loading' | 'ready' | 'forbidden' | 'error'
type AdmissionTab = 'in_progress' | 'admitted' | 'closed'

const admissionSteps = [
  'Personal information',
  'Case and referral',
  'Health assessment',
  'Room assignment',
  'Facial registration',
  'QR wristband',
  'Review and complete',
]

function optionFor<T extends string>(
  options: Array<{ key: T; label: string }>,
  value: FormDataEntryValue | null,
) {
  return options.find((option) => option.key === value)?.key
}

function labelFor<T extends string>(options: Array<{ key: T; label: string }>, key: T) {
  return options.find((option) => option.key === key)?.label ?? key
}

function displayDate(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

const latestAllowedBirthDate = new Date().toISOString().slice(0, 10)

function daysBetween(value: string, end: string | null | undefined, today: Date) {
  const [year, month, day] = value.split('-').map(Number)
  const started = Date.UTC(year, month - 1, day)
  const endDate = end ? new Date(end) : today
  const endUtc = Date.UTC(endDate.getFullYear(), endDate.getMonth(), endDate.getDate())
  return Math.max(0, Math.floor((endUtc - started) / 86_400_000))
}

function sortAdmissions(records: AdmissionApplication[]) {
  return [...records].sort(
    (left, right) =>
      Number(left.status !== 'in_progress') - Number(right.status !== 'in_progress') ||
      right.referralDate.localeCompare(left.referralDate) ||
      right.admissionNumber.localeCompare(left.admissionNumber),
  )
}

export default function AdmissionsManagementPage() {
  const [today] = useState(() => new Date())
  const todayDateValue = today.toISOString().slice(0, 10)
  const [pageState, setPageState] = useState<PageState>('loading')
  const [session, setSession] = useState<AuthSession | null>(null)
  const [admissions, setAdmissions] = useState<AdmissionApplication[]>([])
  const [rooms, setRooms] = useState<ResidentRoom[]>([])
  const [tab, setTab] = useState<AdmissionTab>('in_progress')
  const [pageError, setPageError] = useState('')
  const [dialogError, setDialogError] = useState('')
  const [notice, setNotice] = useState('')
  const [formTarget, setFormTarget] = useState<AdmissionApplication | null | undefined>(undefined)
  const [selectedReferralSource, setSelectedReferralSource] = useState<AdmissionReferralSource | ''>('')
  const [selectedCaseType, setSelectedCaseType] = useState<AdmissionCaseType | ''>('')
  const [selectedRoomId, setSelectedRoomId] = useState('')
  const [admissionProgress, setAdmissionProgress] = useState<AdmissionProgress | null>(null)
  const [healthAssessment, setHealthAssessment] = useState<HealthAssessment | null>(null)
  const [faceDescriptor, setFaceDescriptor] = useState<number[] | null>(null)
  const [facePortrait, setFacePortrait] = useState<File | null>(null)
  const [facePortraitUploaded, setFacePortraitUploaded] = useState(false)
  const [faceConsent, setFaceConsent] = useState(false)
  const [faceEnrollmentSaved, setFaceEnrollmentSaved] = useState(false)
  const [qrPayload, setQrPayload] = useState('')
  const [qrResidentNumber, setQrResidentNumber] = useState('')
  const [wizardStep, setWizardStep] = useState(0)
  const formRef = useRef<HTMLFormElement>(null)
  const [pendingClosure, setPendingClosure] = useState<AdmissionApplication | null>(null)
  const [isSaving, setIsSaving] = useState(false)
  const [isClosing, setIsClosing] = useState(false)

  useEffect(() => {
    let active = true

    async function initializePage() {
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

        setSession(restoredSession)

        if (!['admin', 'social_worker', 'nurse'].includes(restoredSession.staff.roleKey)) {
          setPageState('forbidden')
          return
        }

        const [records, availableRooms] = await Promise.all([listAdmissions(), listRooms()])

        if (active) {
          setAdmissions(records)
          setRooms(availableRooms)
          const routeParts = window.location.pathname.split('/').filter(Boolean)
          const recordId = routeParts[2]

          if (recordId === 'new') {
            if (restoredSession.staff.roleKey === 'admin' || restoredSession.staff.roleKey === 'social_worker') {
              setFormTarget(null)
            } else {
              setPageState('forbidden')
              return
            }
          } else if (recordId) {
            const admission = records.find((item) => item.id === recordId)

            if (!admission) {
              setPageError('The admission application could not be found.')
              setPageState('error')
              return
            }

            if (admission.status !== 'in_progress') {
              setPageError('This application is already finalized and cannot be continued.')
              setPageState('error')
              return
            }

            setSelectedReferralSource(admission.referralSource)
            setSelectedCaseType(admission.caseType ?? '')
            setWizardStep(restoredSession.staff.roleKey === 'nurse' ? 2 : 0)
            setFormTarget(admission)
            const [progress, assessment] = await Promise.all([
              getAdmissionProgress(admission.id),
              getAdmissionHealth(admission.id),
            ])
            setAdmissionProgress(progress)
            setSelectedRoomId(progress.roomId ?? '')
            setFaceEnrollmentSaved(progress.faceRegistered)
            setHealthAssessment(assessment)
          }
          setPageState('ready')
        }
      } catch (error) {
        if (active) {
          setPageError(
            error instanceof Error ? error.message : 'Admission applications could not be loaded.',
          )
          setPageState('error')
        }
      }
    }

    void initializePage()

    return () => {
      active = false
    }
  }, [])

  const visibleAdmissions = useMemo(() => {
    if (tab === 'in_progress') {
      return admissions.filter((admission) => admission.status === 'in_progress')
    }

    return admissions.filter((admission) =>
      tab === 'admitted' ? admission.status === 'admitted' : ['declined', 'withdrawn'].includes(admission.status),
    )
  }, [admissions, tab])

  async function handleSignOut() {
    try {
      await signOut()
      window.location.replace('/mis/login')
    } catch (error) {
      setPageError(error instanceof Error ? error.message : 'We could not end your session.')
    }
  }

  function readAdmissionInput(formData: FormData): AdmissionInput | null {
    const nameStatus = optionFor(nameStatuses, formData.get('nameStatus'))
    const sex = optionFor(sexOptions, formData.get('sex'))
    const referralSource = optionFor(referralSources, formData.get('referralSource'))
    const caseType = optionFor(caseTypes, formData.get('caseType'))
    const careLevel = optionFor(careLevels, formData.get('careLevel'))
    const referralSourceOtherDetail =
      String(formData.get('referralSourceOtherDetail') ?? '').trim() || null
    const otherCaseTypeDetail = String(formData.get('otherCaseTypeDetail') ?? '').trim() || null
    const birthDate = String(formData.get('birthDate') ?? '') || null
    const birthDateEstimated = formData.get('birthDateEstimated') === 'on'
    const estimatedAgeText = String(formData.get('estimatedAge') ?? '').trim()
    const estimatedAge = estimatedAgeText ? Number(estimatedAgeText) : null

    if (!nameStatus || !sex || !referralSource || !caseType || !careLevel) {
      setDialogError('Choose a valid value for each referral category.')
      return null
    }

    if (referralSource === 'other' && (!referralSourceOtherDetail || referralSourceOtherDetail.length < 2)) {
      setDialogError('Describe the referral source when Other is selected.')
      return null
    }

    if (caseType === 'other' && (!otherCaseTypeDetail || otherCaseTypeDetail.length < 2)) {
      setDialogError('Describe the case type when Other is selected.')
      return null
    }

    if (
      (birthDateEstimated && !birthDate) ||
      (Boolean(birthDate) && estimatedAge !== null) ||
      (estimatedAge !== null &&
        (!Number.isInteger(estimatedAge) || estimatedAge < 1 || estimatedAge > 130))
    ) {
      setDialogError('Enter either a birth date or an estimated age between 1 and 130.')
      return null
    }

    return {
      applicantName: String(formData.get('applicantName') ?? ''),
      nameStatus,
      sex,
      referralSource,
      referralSourceOtherDetail,
      referredBy: String(formData.get('referredBy') ?? '').trim() || null,
      referralDate: String(formData.get('referralDate') ?? ''),
      reason: String(formData.get('reason') ?? ''),
      birthDate,
      birthDateEstimated,
      estimatedAge,
      birthplace: String(formData.get('birthplace') ?? '').trim() || null,
      homeAddress: String(formData.get('homeAddress') ?? '').trim() || null,
      contactNumber: String(formData.get('contactNumber') ?? '').trim() || null,
      emergencyContactName: String(formData.get('emergencyContactName') ?? '').trim() || null,
      emergencyContactRelationship:
        String(formData.get('emergencyContactRelationship') ?? '').trim() || null,
      emergencyContactNumber: String(formData.get('emergencyContactNumber') ?? '').trim() || null,
      caseType,
      otherCaseTypeDetail,
      careLevel,
    }
  }

  async function persistAdmissionDetails() {
    const form = formRef.current

    if (!form) {
      return null
    }

    const input = readAdmissionInput(new FormData(form))

    if (!input) {
      return null
    }

    const savedAdmission = formTarget
      ? await updateAdmission(formTarget.id, input)
      : await createAdmission(input)

    setAdmissions((current) =>
      sortAdmissions(
        formTarget
          ? current.map((admission) =>
              admission.id === savedAdmission.id ? savedAdmission : admission,
            )
          : [savedAdmission, ...current],
      ),
    )
    if (!formTarget) {
      window.history.replaceState(null, '', `/mis/admissions/${encodeURIComponent(savedAdmission.id)}`)
    }
    setFormTarget(savedAdmission)
    setNotice(formTarget ? 'Admission details saved.' : 'Admission application created.')
    return savedAdmission
  }

  function readHealthAssessment(formData: FormData): HealthAssessmentInput {
    return {
      bloodPressure: String(formData.get('bloodPressure') ?? '').trim(),
      temperatureC: Number(formData.get('temperatureC')),
      pulseBpm: Number(formData.get('pulseBpm')),
      oxygenSaturation: Number(formData.get('oxygenSaturation')),
      medicalHistory: String(formData.get('medicalHistory') ?? '').trim(),
      allergies: String(formData.get('allergies') ?? '').trim(),
      currentMedications: String(formData.get('currentMedications') ?? '').trim(),
      mobilityNotes: String(formData.get('mobilityNotes') ?? '').trim(),
      assessmentNotes: String(formData.get('assessmentNotes') ?? '').trim(),
    }
  }

  async function refreshAdmissionProgress(admissionId: string) {
    const [progress, assessment] = await Promise.all([
      getAdmissionProgress(admissionId),
      getAdmissionHealth(admissionId),
    ])
    setAdmissionProgress(progress)
    setSelectedRoomId(progress.roomId ?? '')
    setFaceEnrollmentSaved(progress.faceRegistered)
    setHealthAssessment(assessment)
  }

  async function handleStepContinue() {
    const form = formRef.current

    if (!form) {
      return
    }

    const currentStep = form?.querySelector<HTMLFieldSetElement>(
      `[data-admission-step="${wizardStep}"]`,
    )

    if (currentStep && !currentStep.reportValidity()) {
      return
    }

    setDialogError('')
    setIsSaving(true)

    try {
      if (wizardStep === 1 && session?.staff.roleKey !== 'nurse') {
        const savedAdmission = await persistAdmissionDetails()

        if (!savedAdmission) {
          return
        }
        await refreshAdmissionProgress(savedAdmission.id)
      }

      if (wizardStep === 2 && session?.staff.roleKey !== 'social_worker') {
        if (!formTarget) {
          setDialogError('Save the personal and case details before recording a health assessment.')
          return
        }

        const healthInput = readHealthAssessment(new FormData(form))
        const missingHealthField = [
          ['Blood pressure', healthInput.bloodPressure],
          ['Medical history', healthInput.medicalHistory],
          ['Allergies', healthInput.allergies],
          ['Current medications', healthInput.currentMedications],
          ['Mobility notes', healthInput.mobilityNotes],
          ['Assessment notes', healthInput.assessmentNotes],
        ].find(([, value]) => value.length < 2)

        if (missingHealthField) {
          setDialogError(`Complete ${missingHealthField[0].toLowerCase()}. Enter "None" when there is nothing to report.`)
          return
        }

        await saveAdmissionHealth(formTarget.id, healthInput)
        await refreshAdmissionProgress(formTarget.id)

        if (session?.staff.roleKey === 'nurse') {
          setNotice('Nurse health assessment saved.')
          window.location.assign('/mis/admissions')
          return
        }
      }

      if (wizardStep === 3 && session?.staff.roleKey !== 'nurse') {
        if (!formTarget || !selectedRoomId) {
          setDialogError('Choose an available room before continuing.')
          return
        }

        await assignAdmissionRoom(formTarget.id, selectedRoomId)
        await refreshAdmissionProgress(formTarget.id)
        setNotice('Room assignment saved.')
      }

      if (wizardStep === 4 && session?.staff.roleKey !== 'nurse') {
        if (!formTarget) {
          setDialogError('Save the admission before registering a face descriptor.')
          return
        }

        if (admissionProgress?.faceRegistered || faceEnrollmentSaved) {
          setWizardStep((step) => Math.min(step + 1, 6))
          return
        }

        if (!faceDescriptor || !facePortrait || !faceConsent) {
          setDialogError('Capture a face descriptor and portrait, then record consent before continuing.')
          return
        }

        if (!facePortraitUploaded) {
          await uploadAdmissionDocument(formTarget.id, {
            file: facePortrait,
            documentType: 'profile_photo',
            otherDetail: null,
          })
          setFacePortraitUploaded(true)
        }
        await enrollAdmissionFace(formTarget.id, faceDescriptor, residentFaceModelVersion)
        setFaceEnrollmentSaved(true)
        await refreshAdmissionProgress(formTarget.id)
        setNotice('Facial descriptor registered and portrait saved to the resident profile.')
      }

      setWizardStep((step) => Math.min(step + 1, 6))
    } catch (error) {
      setDialogError(
        error instanceof Error ? error.message : 'The admission step could not be saved.',
      )
    } finally {
      setIsSaving(false)
    }
  }

  async function handleSaveAdmission(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setDialogError('')
    setPageError('')
    setIsSaving(true)

    if (session?.staff.roleKey === 'nurse') {
      setIsSaving(false)
      return
    }

    try {
      const savedAdmission = await persistAdmissionDetails()

      if (!savedAdmission) {
        return
      }

      const result = await completeAdmission(savedAdmission.id)
      const now = new Date().toISOString()
      setAdmissions((current) =>
        sortAdmissions(
          current.map((admission) =>
            admission.id === savedAdmission.id
              ? {
                  ...admission,
                  status: 'admitted',
                  residentId: result.resident.id,
                  admittedAt: now,
                  closedAt: now,
                  updatedAt: now,
                }
              : admission,
          ),
        ),
      )
      setFormTarget({
        ...savedAdmission,
        status: 'admitted',
        residentId: result.resident.id,
        admittedAt: now,
        closedAt: now,
        updatedAt: now,
      })
      setQrPayload(result.resident.qrPayload)
      setQrResidentNumber(result.resident.residentNumber)
      setWizardStep(5)
      setNotice(`Admission completed. Resident number: ${result.resident.residentNumber}`)
    } catch (error) {
      setDialogError(
        error instanceof Error ? error.message : 'The admission could not be completed.',
      )
    } finally {
      setIsSaving(false)
    }
  }

  async function handleCloseAdmission(status: 'declined' | 'withdrawn') {
    if (!pendingClosure) {
      return
    }

    setPageError('')
    setIsClosing(true)

    try {
      const closedAdmission = await closeAdmission(pendingClosure.id, status)
      setAdmissions((current) =>
        sortAdmissions(
          current.map((admission) =>
            admission.id === closedAdmission.id ? closedAdmission : admission,
          ),
        ),
      )
      setNotice(
        status === 'declined'
          ? 'Application marked as declined.'
          : 'Application marked as withdrawn.',
      )
      setPendingClosure(null)
    } catch (error) {
      setPageError(
        error instanceof Error ? error.message : 'The admission application could not be closed.',
      )
    } finally {
      setIsClosing(false)
    }
  }

  if (pageState === 'loading') {
    return <MisPageLoading activeItem="admissions" breadcrumbs={['Business Operations', 'Resident Management', 'Admissions']} label="Loading admissions" onSignOut={() => void handleSignOut()} session={session} />
  }

  if (pageState === 'forbidden' || pageState === 'error') {
    const forbidden = pageState === 'forbidden'

    return (
      <main className="grid min-h-screen place-items-center bg-rose-50 px-4 py-10">
        <section className="w-full max-w-md rounded-3xl border border-rose-200 bg-white p-8 shadow-xl">
          <h1 className="font-display text-3xl text-wine-950">
            {forbidden ? 'Admissions access restricted' : 'Admissions unavailable'}
          </h1>
          <p aria-live="polite" className="mt-3 text-sm leading-6 text-stone-600" role="alert">
            {forbidden
              ? 'Only administrators and social workers can manage admission applications.'
              : pageError}
          </p>
          <a
            className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-xl bg-wine-900 px-4 font-semibold text-white"
            href="/mis"
          >
            <ArrowLeft aria-hidden="true" size={17} />
            Return to MIS
          </a>
        </section>
      </main>
    )
  }

  if (!session) {
    return (
      <main className="grid min-h-screen place-items-center bg-[#fff4f3] px-4">
        <p className="text-sm text-red-800" role="alert">
          The staff session could not be restored. Please sign in again.
        </p>
      </main>
    )
  }

  const isNurse = session.staff.roleKey === 'nurse'
  const canManageAdmissions = session.staff.roleKey === 'admin' || session.staff.roleKey === 'social_worker'
  const inProgressCount = admissions.filter((admission) => admission.status === 'in_progress').length
  const admittedCount = admissions.filter((admission) => admission.status === 'admitted').length
  const closedCount = admissions.filter((admission) => ['declined', 'withdrawn'].includes(admission.status)).length

  return (
    <>
      {formTarget === undefined && (
      <MisLayout
        activeItem="admissions"
        breadcrumbs={['Business Operations', 'Resident Management', 'Admissions']}
        onSignOut={() => void handleSignOut()}
        session={session}
      >
        <section className="space-y-5">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#9b1850]">
                Resident management
              </p>
              <h1 className="mt-1 text-2xl font-bold text-ink">Admissions</h1>
              <p className="mt-1 max-w-3xl text-sm text-stone-600">
                Review referrals, complete resident assessments, assign rooms, and register identity
                before admission.
              </p>
            </div>
            {canManageAdmissions && <button
              className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white transition hover:bg-[#5e0025]"
              onClick={() => {
                window.location.assign('/mis/admissions/new')
              }}
              type="button"
            >
              <Plus aria-hidden="true" size={16} />
              New admission
            </button>}
          </div>

          {pageError && (
            <p
              aria-live="polite"
              className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-800"
              role="alert"
            >
              {pageError}
            </p>
          )}
          {notice && (
            <p
              aria-live="polite"
              className="rounded-lg bg-emerald-50 px-4 py-3 text-sm text-emerald-900"
              role="status"
            >
              {notice}
            </p>
          )}

          <div className="border-b border-[#ead6dc]">
            <div
              aria-label="Admission application status"
              className="flex gap-5"
              role="tablist"
            >
              <button
                aria-selected={tab === 'in_progress'}
                aria-controls="admissions-list-panel"
                className={`border-b-2 px-1 py-3 text-sm font-semibold ${
                  tab === 'in_progress'
                    ? 'border-[#78002f] text-[#78002f]'
                    : 'border-transparent text-stone-500 hover:text-stone-800'
                }`}
                id="admissions-in-progress-tab"
                onClick={() => setTab('in_progress')}
                role="tab"
                type="button"
              >
                In progress <span className="ml-1 text-xs">{inProgressCount}</span>
              </button>
              <button
                aria-selected={tab === 'admitted'}
                aria-controls="admissions-list-panel"
                className={`border-b-2 px-1 py-3 text-sm font-semibold ${
                  tab === 'admitted'
                    ? 'border-[#78002f] text-[#78002f]'
                    : 'border-transparent text-stone-500 hover:text-stone-800'
                }`}
                id="admissions-admitted-tab"
                onClick={() => setTab('admitted')}
                role="tab"
                type="button"
              >
                Recently admitted <span className="ml-1 text-xs">{admittedCount}</span>
              </button>
              <button
                aria-selected={tab === 'closed'}
                aria-controls="admissions-list-panel"
                className={`border-b-2 px-1 py-3 text-sm font-semibold ${
                  tab === 'closed'
                    ? 'border-[#78002f] text-[#78002f]'
                    : 'border-transparent text-stone-500 hover:text-stone-800'
                }`}
                id="admissions-closed-tab"
                onClick={() => setTab('closed')}
                role="tab"
                type="button"
              >
                Declined / withdrawn <span className="ml-1 text-xs">{closedCount}</span>
              </button>
            </div>
          </div>

          <div
            aria-labelledby={`admissions-${tab === 'in_progress' ? 'in-progress' : tab}-tab`}
            className="overflow-hidden rounded-lg border border-[#f1dddd] bg-white"
            id="admissions-list-panel"
            role="tabpanel"
          >
            {visibleAdmissions.length === 0 ? (
              <div className="px-5 py-14 text-center">
                <ClipboardPlus aria-hidden="true" className="mx-auto text-wine-800" size={30} />
                <p className="mt-3 font-semibold text-ink">
                  {tab === 'in_progress' ? 'No applications in progress' : tab === 'admitted' ? 'No recently admitted residents' : 'No declined or withdrawn applications'}
                </p>
                <p className="mt-2 text-sm text-stone-600">
                  {tab === 'in_progress'
                    ? 'Start an application when a new referral is received.'
                    : tab === 'admitted' ? 'Completed admissions will appear here.' : 'Declined and withdrawn referrals will appear here.'}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[980px] text-left text-sm">
                  <thead className="bg-[#fff9f9] text-xs text-stone-600">
                    <tr>
                      <th className="px-3 py-3 font-semibold">Applicant</th>
                      <th className="px-3 py-3 font-semibold">Admission no.</th>
                      <th className="px-3 py-3 font-semibold">Referral date</th>
                      <th className="px-3 py-3 font-semibold">Referral source</th>
                      <th className="px-3 py-3 font-semibold">
                        {tab === 'in_progress' ? 'Waiting on' : 'Status'}
                      </th>
                      {tab === 'in_progress' && <th className="px-3 py-3 font-semibold">Progress</th>}
                      <th className="px-3 py-3 font-semibold">
                        {tab === 'in_progress' ? 'Days open' : 'Days to close'}
                      </th>
                      {tab === 'in_progress' && <th className="px-3 py-3 font-semibold">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#f2e3e3]">
                    {visibleAdmissions.map((admission) => (
                      <tr className="align-middle hover:bg-[#fffafa]" key={admission.id}>
                        <td className="px-3 py-3">
                          <p className="font-semibold text-ink">{admission.applicantName}</p>
                          <p className="mt-1 text-xs text-stone-500">
                            {labelFor(nameStatuses, admission.nameStatus)}
                          </p>
                        </td>
                        <td className="px-3 py-3 text-stone-700">{admission.admissionNumber}</td>
                        <td className="px-3 py-3 text-stone-700">{displayDate(admission.referralDate)}</td>
                        <td className="px-3 py-3 text-stone-700">
                          {labelFor(referralSources, admission.referralSource)}
                          {admission.referralSource === 'other' &&
                            admission.referralSourceOtherDetail &&
                            `: ${admission.referralSourceOtherDetail}`}
                        </td>
                        <td className="px-3 py-3">
                          {admission.status === 'in_progress' ? (
                            <span className="text-sm font-medium text-stone-700">{admission.waitingOn ?? 'In progress'}</span>
                          ) : (
                            <span className="rounded-full bg-stone-100 px-2.5 py-1 text-xs font-semibold capitalize text-stone-700">
                              {admission.status === 'admitted' ? 'Admitted' : admission.status}
                            </span>
                          )}
                        </td>
                        {tab === 'in_progress' && (
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-2">
                              <div aria-label={`${admission.progress ?? 0}% complete`} className="h-1.5 w-20 overflow-hidden rounded-full bg-stone-100">
                                <div className="h-full rounded-full bg-[#9b1850]" style={{ width: `${admission.progress ?? 0}%` }} />
                              </div>
                              <span className="text-xs text-stone-600">{admission.progress ?? 0}%</span>
                            </div>
                          </td>
                        )}
                        <td className="px-3 py-3 text-stone-700">
                          {daysBetween(admission.referralDate, admission.closedAt, today)}
                        </td>
                        {tab === 'in_progress' && (
                          <td className="px-3 py-3">
                            <div className="flex items-center gap-2">
                              <a
                                className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[#dfcccc] px-3 text-xs font-semibold text-stone-700 hover:bg-stone-50"
                                href={`/mis/admissions/${encodeURIComponent(admission.id)}`}
                              >
                                <Pencil aria-hidden="true" size={14} />
                                {isNurse ? 'Health assessment' : 'Continue'}
                              </a>
                              {!isNurse && <button
                                className="min-h-8 rounded-md px-2 text-xs font-semibold text-stone-500 hover:bg-stone-100"
                                onClick={() => setPendingClosure(admission)}
                                type="button"
                              >
                                Close
                              </button>}
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </section>
      </MisLayout>
      )}

      {formTarget !== undefined && (
        <MisLayout
          activeItem="admissions"
          breadcrumbs={['Business Operations', 'Resident Management', 'Admissions', formTarget?.admissionNumber ?? 'New application']}
          onSignOut={() => void handleSignOut()}
          session={session}
        >
          <section className="space-y-5">
            <header className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <a className="inline-flex items-center gap-2 text-sm font-semibold text-wine-900" href="/mis/admissions">
                  <ArrowLeft aria-hidden="true" size={16} />
                  Back to admissions
                </a>
                <h1 className="mt-3 text-2xl font-bold text-ink">
                  {formTarget ? `Admission ${formTarget.admissionNumber}` : 'New admission'}
                </h1>
                <p className="mt-1 text-sm text-stone-600">
                  {formTarget?.applicantName ?? 'Admission number will be assigned when the referral is saved.'}
                </p>
              </div>
              <button
                className="min-h-9 rounded-md border border-[#dfcccc] px-3 text-sm font-semibold text-stone-700 hover:bg-white"
                onClick={() => window.location.assign('/mis/admissions')}
                type="button"
              >
                Exit application
              </button>
            </header>

            <div className="grid gap-5 lg:grid-cols-[230px_minmax(0,1fr)]">
              {isNurse ? (
                <aside className="h-fit rounded-lg border border-[#f1dddd] bg-white p-4">
                  <h2 className="font-semibold text-ink">Nurse assessment</h2>
                  <p className="mt-2 text-sm leading-6 text-stone-600">
                    Complete the health assessment for this admission. Other workflow steps are managed by the social worker.
                  </p>
                </aside>
              ) : (
                <aside className="h-fit rounded-lg border border-[#f1dddd] bg-white p-4">
                  <h2 className="mb-3 text-sm font-bold uppercase tracking-wide text-stone-600">Steps</h2>
                  <nav aria-label="Admission steps" className="grid gap-1">
                    {admissionSteps.map((label, index) => {
                      const completed = [
                        admissionProgress?.personalInformationComplete,
                        admissionProgress?.caseInformationComplete,
                        admissionProgress?.healthAssessmentComplete,
                        admissionProgress?.roomAssigned,
                        admissionProgress?.faceRegistered || faceEnrollmentSaved,
                        formTarget?.status === 'admitted',
                        false,
                      ][index] ?? false

                      return <button
                        aria-current={wizardStep === index ? 'step' : undefined}
                        className={`flex min-h-10 items-center gap-3 rounded-md px-2.5 text-left text-sm ${
                          wizardStep === index
                            ? 'bg-[#f7e8ee] font-semibold text-[#78002f]'
                            : 'text-stone-700 hover:bg-stone-50'
                        }`}
                        key={label}
                        onClick={() => {
                          if (index <= wizardStep || (index === 6 && formTarget)) {
                            setWizardStep(index)
                            setDialogError('')
                          }
                        }}
                        type="button"
                      >
                        <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${
                          completed ? 'bg-emerald-100 text-emerald-800' : wizardStep === index ? 'bg-[#78002f] text-white' : 'bg-stone-100 text-stone-600'
                        }`}>{completed ? <Check aria-hidden="true" size={14} /> : index + 1}</span>
                        <span>{label}</span>
                      </button>
                    })}
                  </nav>
                </aside>
              )}

              <section className="min-w-0 rounded-lg border border-[#f1dddd] bg-white p-4 sm:p-6">
                {dialogError && (
                  <p aria-live="polite" className="mb-4 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
                    {dialogError}
                  </p>
                )}
                <form
                  className="grid gap-4 sm:grid-cols-2"
                  onSubmit={handleSaveAdmission}
                  ref={formRef}
                >
              <fieldset
                className={`grid gap-4 sm:grid-cols-2 sm:col-span-2 ${wizardStep === 0 ? '' : 'hidden'}`}
                data-admission-step="0"
              >
                <legend className="mb-1 text-sm font-bold text-wine-900">1. Personal information</legend>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Applicant name
                <input
                  autoComplete="off"
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.applicantName ?? ''}
                  maxLength={160}
                  minLength={2}
                  name="applicantName"
                  required
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Name status
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.nameStatus ?? 'known'}
                  name="nameStatus"
                >
                  {nameStatuses.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Sex
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={
                    formTarget?.sex === 'female' || formTarget?.sex === 'male' ? formTarget.sex : ''
                  }
                  name="sex"
                  required
                >
                  <option disabled value="">
                    Choose sex
                  </option>
                  {sexOptions.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Birth date (or estimated age)
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.birthDate ?? ''}
                  max={latestAllowedBirthDate}
                  name="birthDate"
                  type="date"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Estimated age (if birth date is unknown)
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.estimatedAge ?? ''}
                  max={130}
                  min={1}
                  name="estimatedAge"
                  type="number"
                />
              </label>
              <label className="flex min-h-11 items-center gap-2 self-end pb-2 text-sm text-stone-700">
                <input
                  defaultChecked={formTarget?.birthDateEstimated ?? false}
                  name="birthDateEstimated"
                  type="checkbox"
                />
                Birth date is estimated
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Birthplace
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.birthplace ?? ''}
                  maxLength={160}
                  name="birthplace"
                />
                <span className="text-xs font-normal text-stone-500">Required before admitting as a resident.</span>
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Contact number
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.contactNumber ?? ''}
                  maxLength={40}
                  name="contactNumber"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink sm:col-span-2">
                Home address
                <textarea
                  className="min-h-20 rounded-xl border border-stone-300 px-3 py-2 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.homeAddress ?? ''}
                  maxLength={500}
                  name="homeAddress"
                />
                <span className="text-xs font-normal text-stone-500">Required before admitting as a resident.</span>
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Emergency contact name
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.emergencyContactName ?? ''}
                  maxLength={160}
                  name="emergencyContactName"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Emergency contact relationship
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.emergencyContactRelationship ?? ''}
                  maxLength={120}
                  name="emergencyContactRelationship"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Emergency contact number
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.emergencyContactNumber ?? ''}
                  maxLength={40}
                  name="emergencyContactNumber"
                />
              </label>
              </fieldset>
              <fieldset
                className={`grid gap-4 sm:grid-cols-2 sm:col-span-2 ${wizardStep === 1 ? '' : 'hidden'}`}
                data-admission-step="1"
              >
                <legend className="mb-1 text-sm font-bold text-wine-900">2. Case and referral information</legend>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Referral source
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  onChange={(event) =>
                    setSelectedReferralSource(
                      optionFor(referralSources, event.currentTarget.value) ?? '',
                    )
                  }
                  value={selectedReferralSource}
                  name="referralSource"
                  required
                >
                  <option disabled value="">
                    Choose a source
                  </option>
                  {referralSources.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {selectedReferralSource === 'other' && (
                <label className="grid gap-2 text-sm font-semibold text-ink">
                  Specify referral source
                  <input
                    autoComplete="off"
                    className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                    defaultValue={formTarget?.referralSourceOtherDetail ?? ''}
                    maxLength={160}
                    minLength={2}
                    name="referralSourceOtherDetail"
                    required
                  />
                </label>
              )}
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Referred by
                <input
                  autoComplete="off"
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.referredBy ?? ''}
                  maxLength={160}
                  name="referredBy"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Referral date
                <input
                  className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.referralDate ?? todayDateValue}
                  max={todayDateValue}
                  name="referralDate"
                  required
                  type="date"
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink sm:col-span-2">
                Reason for referral
                <textarea
                  className="min-h-24 rounded-xl border border-stone-300 px-3 py-2 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.reason ?? ''}
                  maxLength={2000}
                  minLength={5}
                  name="reason"
                  required
                />
              </label>
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Case type
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  onChange={(event) =>
                    setSelectedCaseType(optionFor(caseTypes, event.currentTarget.value) ?? '')
                  }
                  value={selectedCaseType}
                  name="caseType"
                  required
                >
                  <option disabled value="">
                    Choose a case type
                  </option>
                  {caseTypes.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              {selectedCaseType === 'other' && (
                <label className="grid gap-2 text-sm font-semibold text-ink">
                  Specify case type
                  <input
                    className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                    defaultValue={formTarget?.otherCaseTypeDetail ?? ''}
                    maxLength={160}
                    minLength={2}
                    name="otherCaseTypeDetail"
                    required
                  />
                </label>
              )}
              <label className="grid gap-2 text-sm font-semibold text-ink">
                Care level
                <select
                  className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal outline-none focus:border-wine-800 focus:ring-2 focus:ring-wine-800/15"
                  defaultValue={formTarget?.careLevel ?? ''}
                  name="careLevel"
                  required
                >
                  <option disabled value="">
                    Choose a care level
                  </option>
                  {careLevels.map((option) => (
                    <option key={option.key} value={option.key}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              </fieldset>
              <fieldset
                className={`grid gap-4 sm:grid-cols-2 sm:col-span-2 ${wizardStep === 2 ? '' : 'hidden'}`}
                data-admission-step="2"
              >
                <legend className="mb-1 text-sm font-bold text-wine-900">3. Nurse health assessment</legend>
                {session.staff.roleKey === 'social_worker' ? (
                  <p className="text-sm leading-6 text-stone-600 sm:col-span-2">
                    A nurse must save the assessment before this application can be admitted.
                  </p>
                ) : (
                  <>
                    <p className="text-xs text-stone-600 sm:col-span-2">All assessment fields are required. Enter “None” when there is no history, allergy, medication, or mobility note to record.</p>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Blood pressure
                      <input
                        className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal"
                        defaultValue={healthAssessment?.bloodPressure ?? ''}
                        maxLength={20}
                        minLength={2}
                        name="bloodPressure"
                        required
                      />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Temperature (°C)
                      <input
                        className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal"
                        defaultValue={healthAssessment?.temperatureC ?? ''}
                        max={45}
                        min={25}
                        name="temperatureC"
                        required
                        step="0.1"
                        type="number"
                      />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Pulse (bpm)
                      <input
                        className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal"
                        defaultValue={healthAssessment?.pulseBpm ?? ''}
                        max={250}
                        min={20}
                        name="pulseBpm"
                        required
                        type="number"
                      />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Oxygen saturation (%)
                      <input
                        className="min-h-11 rounded-xl border border-stone-300 px-3 font-normal"
                        defaultValue={healthAssessment?.oxygenSaturation ?? ''}
                        max={100}
                        min={50}
                        name="oxygenSaturation"
                        required
                        type="number"
                      />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Medical history
                      <textarea className="min-h-20 rounded-xl border border-stone-300 px-3 py-2 font-normal" defaultValue={healthAssessment?.medicalHistory ?? ''} maxLength={4000} minLength={2} name="medicalHistory" required />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Allergies
                      <textarea className="min-h-20 rounded-xl border border-stone-300 px-3 py-2 font-normal" defaultValue={healthAssessment?.allergies ?? ''} maxLength={2000} minLength={2} name="allergies" required />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Current medications
                      <textarea className="min-h-20 rounded-xl border border-stone-300 px-3 py-2 font-normal" defaultValue={healthAssessment?.currentMedications ?? ''} maxLength={2000} minLength={2} name="currentMedications" required />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink">
                      Mobility notes
                      <textarea className="min-h-20 rounded-xl border border-stone-300 px-3 py-2 font-normal" defaultValue={healthAssessment?.mobilityNotes ?? ''} maxLength={2000} minLength={2} name="mobilityNotes" required />
                    </label>
                    <label className="grid gap-2 text-sm font-semibold text-ink sm:col-span-2">
                      Assessment notes
                      <textarea
                        className="min-h-24 rounded-xl border border-stone-300 px-3 py-2 font-normal"
                        defaultValue={healthAssessment?.assessmentNotes ?? ''}
                        maxLength={4000}
                        minLength={2}
                        name="assessmentNotes"
                        required
                      />
                    </label>
                  </>
                )}
              </fieldset>
              <fieldset
                className={`grid gap-4 sm:grid-cols-2 sm:col-span-2 ${wizardStep === 3 ? '' : 'hidden'}`}
                data-admission-step="3"
              >
                <legend className="mb-1 text-sm font-bold text-wine-900">4. Room assignment</legend>
                <label className="grid gap-2 text-sm font-semibold text-ink sm:col-span-2">
                  Available room
                  <select
                    className="min-h-11 rounded-xl border border-stone-300 bg-white px-3 font-normal"
                    onChange={(event) => setSelectedRoomId(event.currentTarget.value)}
                    required
                    value={selectedRoomId}
                  >
                    <option disabled value="">
                      Choose a room
                    </option>
                    {rooms
                      .filter(
                        (room) =>
                          room.active &&
                          room.available > 0 &&
                          (room.residentSex === 'any' ||
                            room.residentSex ===
                              (formTarget?.sex === 'female' || formTarget?.sex === 'male'
                                ? formTarget.sex
                                : '')),
                      )
                      .map((room) => (
                        <option key={room.id} value={room.id}>
                          {room.roomCode} · {room.location} · {room.available} bed(s) available
                        </option>
                      ))}
                  </select>
                </label>
                {rooms.length === 0 && (
                  <p className="text-sm text-amber-800 sm:col-span-2">
                    No rooms are registered yet. An administrator must add room capacity before admission.
                  </p>
                )}
              </fieldset>
              <fieldset
                className={`grid gap-4 sm:col-span-2 ${wizardStep === 4 ? '' : 'hidden'}`}
                data-admission-step="4"
              >
                <legend className="mb-1 text-sm font-bold text-wine-900">5. Facial registration</legend>
                <label className="flex items-start gap-3 text-sm leading-6 text-stone-700">
                  <input
                    checked={faceConsent}
                    className="mt-1"
                    onChange={(event) => setFaceConsent(event.currentTarget.checked)}
                    type="checkbox"
                  />
                  <span>
                    The resident or authorized representative consents to storing an encrypted facial
                    descriptor for identification and a cropped portrait as a private profile photo.
                    Face processing occurs in this browser.
                  </span>
                </label>
                <FaceCapture
                  disabled={!faceConsent || isSaving}
                  onDescriptor={(descriptor) => {
                    setFaceDescriptor(descriptor)
                    setFaceEnrollmentSaved(false)
                  }}
                  onPortrait={(portrait) => {
                    setFacePortrait(portrait)
                    setFacePortraitUploaded(false)
                  }}
                />
                {faceEnrollmentSaved && (
                  <p className="text-sm font-semibold text-emerald-800" role="status">
                    Facial descriptor registered.
                  </p>
                )}
              </fieldset>
              <fieldset
                className={`grid gap-4 sm:col-span-2 ${wizardStep === 5 ? '' : 'hidden'}`}
                data-admission-step="5"
              >
                <legend className="mb-1 text-sm font-bold text-wine-900">6. QR wristband</legend>
                {qrPayload ? (
                  <div className="grid justify-items-start gap-3">
                    <QrCodeDisplay payload={qrPayload} residentLabel={qrResidentNumber} />
                    <p className="max-w-xl text-sm leading-6 text-amber-900">
                      This credential contains no name or medical information. It is shown once; print
                      it securely and attach it to the resident’s wristband.
                    </p>
                    <button
                      className="min-h-10 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white"
                      onClick={() => window.location.assign('/mis/admissions')}
                      type="button"
                    >
                      Finish
                    </button>
                  </div>
                ) : (
                  <p className="text-sm leading-6 text-stone-600">
                    A random, opaque QR credential will be issued after the final review. It does not
                    encode personal or medical details.
                  </p>
                )}
              </fieldset>
              <fieldset
                className={`grid gap-3 sm:col-span-2 ${wizardStep === 6 ? '' : 'hidden'}`}
                data-admission-step="6"
              >
                <legend className="mb-1 text-sm font-bold text-wine-900">7. Review and complete</legend>
                <p className="text-sm leading-6 text-stone-600">
                  Admission creates a resident profile, moves the assessment and case records, and
                  issues the QR credential. The application cannot be completed until the nurse
                  assessment, room assignment, and facial registration are saved.
                </p>
                <p className="font-semibold text-ink">
                  {formTarget?.applicantName || 'New applicant'} · {formTarget?.admissionNumber || 'Number assigned on save'}
                </p>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {[
                    ['Personal information', admissionProgress?.personalInformationComplete ?? false],
                    ['Case and referral', admissionProgress?.caseInformationComplete ?? false],
                    ['Health assessment', admissionProgress?.healthAssessmentComplete ?? false],
                    ['Room assignment', admissionProgress?.roomAssigned ?? false],
                    ['Facial registration', admissionProgress?.faceRegistered ?? false],
                  ].map(([label, complete]) => (
                    <li
                      className={`rounded-md px-3 py-2 text-sm ${
                        complete ? 'bg-emerald-50 text-emerald-900' : 'bg-amber-50 text-amber-900'
                      }`}
                      key={String(label)}
                    >
                      {String(label)} · {complete ? 'Complete' : 'Required'}
                    </li>
                  ))}
                </ul>
              </fieldset>
              <div className="flex justify-end gap-3 border-t border-stone-100 pt-4 sm:col-span-2">
                <button
                  className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold text-stone-700 hover:bg-stone-50"
                  onClick={() => window.location.assign('/mis/admissions')}
                  type="button"
                >
                  Cancel
                </button>
                {session.staff.roleKey === 'nurse' ? (
                  <button
                    className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white disabled:opacity-60"
                    disabled={isSaving}
                    onClick={() => void handleStepContinue()}
                    type="button"
                  >
                    {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />}
                    Save health assessment
                  </button>
                ) : (
                  <>
                    {wizardStep > 0 && (
                      <button
                        className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold text-stone-700"
                        onClick={() => setWizardStep((step) => Math.max(step - 1, 0))}
                        type="button"
                      >
                        Back
                      </button>
                    )}
                    {wizardStep < 6 ? (
                      <button
                        className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white disabled:opacity-60"
                        disabled={isSaving}
                        onClick={() => void handleStepContinue()}
                        type="button"
                      >
                        {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />}
                        Continue
                      </button>
                    ) : (
                      <button
                        className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white disabled:opacity-60"
                        disabled={isSaving || Boolean(qrPayload)}
                        type="submit"
                      >
                        {isSaving && <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />}
                        Complete admission
                      </button>
                    )}
                  </>
                )}
              </div>
            </form>
              </section>
            </div>
          </section>
        </MisLayout>
      )}

      {pendingClosure && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-wine-950/50 p-4">
          <section
            aria-labelledby="close-admission-title"
            aria-modal="true"
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
            role="alertdialog"
          >
            <h2 className="font-display text-xl text-wine-950" id="close-admission-title">
              Close this application?
            </h2>
            <p className="mt-2 text-sm leading-6 text-stone-600">
              Choose whether the referral was declined or withdrawn. This can’t be reopened from
              this intake screen.
            </p>
            <p className="mt-3 font-semibold text-ink">            {pendingClosure.applicantName}</p>
            <div className="mt-6 flex flex-wrap justify-end gap-3">
              <button
                className="min-h-10 rounded-md border border-stone-300 px-4 text-sm font-semibold text-stone-700 hover:bg-stone-50"
                disabled={isClosing}
                onClick={() => setPendingClosure(null)}
                type="button"
              >
                Cancel
              </button>
              <button
                className="min-h-10 rounded-md border border-red-300 px-4 text-sm font-semibold text-red-800 hover:bg-red-50 disabled:opacity-60"
                disabled={isClosing}
                onClick={() => void handleCloseAdmission('withdrawn')}
                type="button"
              >
                Withdraw
              </button>
              <button
                className="min-h-10 rounded-md bg-[#78002f] px-4 text-sm font-semibold text-white hover:bg-[#5e0025] disabled:opacity-60"
                disabled={isClosing}
                onClick={() => void handleCloseAdmission('declined')}
                type="button"
              >
                Decline
              </button>
            </div>
          </section>
        </div>
      )}
    </>
  )
}
