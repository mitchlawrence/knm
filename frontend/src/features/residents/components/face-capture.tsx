import { Camera, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export const residentFaceModelVersion = '@vladmandic/face-api-1.7.15/ssd_mobilenetv1'

let modelLoadPromise: Promise<typeof import('@vladmandic/face-api')> | null = null

function loadFaceModels() {
  modelLoadPromise ??= import('@vladmandic/face-api')
    .then(async (faceapi) => {
      await Promise.all([
        faceapi.nets.ssdMobilenetv1.loadFromUri('/models'),
        faceapi.nets.faceLandmark68Net.loadFromUri('/models'),
        faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
      ])
      return faceapi
    })
    .catch((error: unknown) => {
      modelLoadPromise = null
      throw error
    })

  return modelLoadPromise
}

interface FaceCaptureProps {
  disabled?: boolean
  onDescriptor: (descriptor: number[]) => void
  onPortrait?: (portrait: File) => void
  onScanFailure?: () => void
}

function createPortrait(video: HTMLVideoElement, box: { x: number; y: number; width: number; height: number }) {
  const padding = Math.max(box.width, box.height) * 0.3
  const left = Math.max(0, box.x - padding)
  const top = Math.max(0, box.y - padding)
  const right = Math.min(video.videoWidth, box.x + box.width + padding)
  const bottom = Math.min(video.videoHeight, box.y + box.height + padding)
  const sourceWidth = right - left
  const sourceHeight = bottom - top
  const scale = Math.min(1, 512 / Math.max(sourceWidth, sourceHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(sourceWidth * scale))
  canvas.height = Math.max(1, Math.round(sourceHeight * scale))
  const context = canvas.getContext('2d')

  if (!context) {
    throw new Error('The captured portrait could not be prepared.')
  }

  context.drawImage(video, left, top, sourceWidth, sourceHeight, 0, 0, canvas.width, canvas.height)

  return new Promise<File>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('The captured portrait could not be prepared.'))
        return
      }

      resolve(new File([blob], `resident-profile-${Date.now()}.jpg`, { type: 'image/jpeg' }))
    }, 'image/jpeg', 0.88)
  })
}

export default function FaceCapture({
  disabled = false,
  onDescriptor,
  onPortrait,
  onScanFailure,
}: FaceCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [cameraState, setCameraState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [error, setError] = useState('')
  const [isCapturing, setIsCapturing] = useState(false)
  const [captureStep, setCaptureStep] = useState('')

  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((track) => track.stop())
    },
    [],
  )

  async function startCamera() {
    setError('')
    setCameraState('loading')

    try {
      await loadFaceModels()
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
      })
      streamRef.current = stream

      if (!videoRef.current) {
        stream.getTracks().forEach((track) => track.stop())
        setCameraState('error')
        setError('The camera preview could not be opened.')
        return
      }

      videoRef.current.srcObject = stream
      await videoRef.current.play()
      setCameraState('ready')
    } catch (captureError) {
      setCameraState('error')
      setError(
        captureError instanceof DOMException && captureError.name === 'NotAllowedError'
          ? 'Allow camera access in your browser, then try again.'
          : 'Face models or the camera could not be loaded. Check the connection and try again.',
      )
    }
  }

  async function captureDescriptor() {
    const video = videoRef.current

    if (!video || cameraState !== 'ready') {
      return
    }

    if (video.videoWidth === 0 || video.videoHeight === 0) {
      setError('The camera is not ready yet. Wait for the preview and try again.')
      return
    }

    setError('')
    setIsCapturing(true)
    let descriptorReady = false

    try {
      setCaptureStep('Preparing camera frame…')
      await new Promise((resolve) => window.setTimeout(resolve, 60))
      const faceapi = await loadFaceModels()
      const descriptors: number[][] = []
      let portraitBox: { x: number; y: number; width: number; height: number } | null = null
      const inferenceCanvas = document.createElement('canvas')
      const inferenceScale = Math.min(1, 320 / Math.max(video.videoWidth, video.videoHeight))
      inferenceCanvas.width = Math.max(1, Math.round(video.videoWidth * inferenceScale))
      inferenceCanvas.height = Math.max(1, Math.round(video.videoHeight * inferenceScale))
      const inferenceContext = inferenceCanvas.getContext('2d')

      if (!inferenceContext) {
        throw new Error('The camera frame could not be prepared.')
      }

      for (let sample = 0; sample < 2; sample += 1) {
        if (sample > 0) {
          setCaptureStep('Checking a second frame…')
          await new Promise((resolve) => window.setTimeout(resolve, 80))
        } else {
          setCaptureStep('Detecting and verifying the face…')
        }

        inferenceContext.drawImage(video, 0, 0, inferenceCanvas.width, inferenceCanvas.height)
        const detections = await faceapi
          .detectAllFaces(
            inferenceCanvas,
            new faceapi.SsdMobilenetv1Options({ minConfidence: 0.65, maxResults: 2 }),
          )
          .withFaceLandmarks()
          .withFaceDescriptors()

        if (detections.length !== 1) {
          setError(
            detections.length === 0
              ? 'No face was detected. Face the camera in good lighting and try again.'
              : 'Only one person should be in the camera frame.',
          )
          return
        }

        const detectedBox = detections[0].detection.box
        const faceBox = {
          x: detectedBox.x / inferenceScale,
          y: detectedBox.y / inferenceScale,
          width: detectedBox.width / inferenceScale,
          height: detectedBox.height / inferenceScale,
        }
        portraitBox ??= {
          x: faceBox.x,
          y: faceBox.y,
          width: faceBox.width,
          height: faceBox.height,
        }
        if (faceBox.width < video.videoWidth * 0.16 || faceBox.height < video.videoHeight * 0.16) {
          setError('Move a little closer so the camera can capture a clear face.')
          return
        }

        descriptors.push(Array.from(detections[0].descriptor))
      }

      const averagedDescriptor = Array.from({ length: descriptors[0].length }, (_, index) =>
        descriptors.reduce((total, descriptor) => total + descriptor[index], 0) / descriptors.length,
      )
      if (onPortrait && portraitBox) {
        setCaptureStep('Preparing private profile portrait…')
        onPortrait(await createPortrait(video, portraitBox))
      }
      onDescriptor(averagedDescriptor)
      descriptorReady = true
    } catch (captureError) {
      setError(
        captureError instanceof Error
          ? captureError.message
          : 'The face could not be processed. Adjust the camera and try again.',
      )
    } finally {
      setIsCapturing(false)
      setCaptureStep('')
      if (!descriptorReady) onScanFailure?.()
    }
  }

  return (
    <div className="space-y-3">
      <div className="overflow-hidden rounded-xl bg-stone-950">
        <video
          aria-label="Local face camera preview"
          autoPlay
          className="aspect-video w-full object-cover"
          muted
          playsInline
          ref={videoRef}
        />
        {isCapturing && (
          <div
            aria-live="polite"
            className="flex items-center justify-center gap-2 bg-wine-950 px-3 py-2 text-sm font-medium text-white"
            role="status"
          >
            <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />
            {captureStep || 'Processing face on this device…'}
          </div>
        )}
      </div>
      {error && (
        <p aria-live="polite" className="text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {cameraState !== 'ready' ? (
          <button
            className="inline-flex min-h-10 items-center gap-2 rounded-md border border-[#dfcccc] px-3 text-sm font-semibold text-wine-900 disabled:opacity-50"
            disabled={disabled || cameraState === 'loading'}
            onClick={() => void startCamera()}
            type="button"
          >
            {cameraState === 'loading' ? (
              <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />
            ) : (
              <Camera aria-hidden="true" size={16} />
            )}
            {cameraState === 'loading' ? 'Loading camera and models' : 'Start camera'}
          </button>
        ) : (
          <button
            className="inline-flex min-h-10 items-center gap-2 rounded-md bg-[#78002f] px-3 text-sm font-semibold text-white disabled:opacity-50"
            disabled={disabled || isCapturing}
            onClick={() => void captureDescriptor()}
            type="button"
          >
            {isCapturing && <LoaderCircle aria-hidden="true" className="animate-spin" size={16} />}
            {isCapturing ? 'Processing on this device' : 'Capture face descriptor'}
          </button>
        )}
      </div>
      <p className="text-xs leading-5 text-stone-600">
        {onPortrait
          ? 'Face detection and descriptor creation run in this browser. Enrollment saves a cropped portrait as a private resident profile photo and sends only the encrypted descriptor for recognition.'
          : 'Face detection and descriptor creation run in this browser. Camera images remain on this device; only the encrypted numerical descriptor is sent for identification.'}
      </p>
    </div>
  )
}
