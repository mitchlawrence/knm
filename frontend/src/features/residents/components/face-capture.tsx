import { Camera, LoaderCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export const residentFaceModelVersion = '@vladmandic/face-api-1.7.15/ssd_mobilenetv1'

let modelLoadPromise: Promise<typeof import('@vladmandic/face-api')> | null = null

function loadFaceModels() {
  modelLoadPromise ??= import('@vladmandic/face-api').then(async (faceapi) => {
    await Promise.all([
      faceapi.nets.ssdMobilenetv1.loadFromUri('/models'),
      faceapi.nets.faceLandmark68Net.loadFromUri('/models'),
      faceapi.nets.faceRecognitionNet.loadFromUri('/models'),
    ])
    return faceapi
  })

  return modelLoadPromise
}

interface FaceCaptureProps {
  disabled?: boolean
  onDescriptor: (descriptor: number[]) => void
}

export default function FaceCapture({ disabled = false, onDescriptor }: FaceCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const [cameraState, setCameraState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle')
  const [error, setError] = useState('')
  const [isCapturing, setIsCapturing] = useState(false)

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
        video: { facingMode: 'user', width: { ideal: 720 }, height: { ideal: 540 } },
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

    setError('')
    setIsCapturing(true)

    try {
      const faceapi = await loadFaceModels()
      const detections = await faceapi
        .detectAllFaces(
          video,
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

      onDescriptor(Array.from(detections[0].descriptor))
    } catch {
      setError('The face could not be processed. Adjust the camera and try again.')
    } finally {
      setIsCapturing(false)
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
        Face detection and descriptor creation run in this browser. Camera images are not uploaded;
        only an encrypted numerical descriptor is sent to the server.
      </p>
    </div>
  )
}
