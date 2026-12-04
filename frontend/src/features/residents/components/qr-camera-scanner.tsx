import QrScanner from 'qr-scanner'
import { useEffect, useRef, useState } from 'react'

interface QrCameraScannerProps {
  onScan: (payload: string) => void
}

export default function QrCameraScanner({ onScan }: QrCameraScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    const video = videoRef.current

    if (!video) {
      return
    }

    const scanner = new QrScanner(
      video,
      (result) => {
        onScan(result.data)
        void scanner.stop()
      },
      { preferredCamera: 'environment', highlightScanRegion: true, highlightCodeOutline: true },
    )

    void scanner.start().catch((scanError: unknown) => {
      setError(
        scanError instanceof Error && scanError.name === 'NotAllowedError'
          ? 'Allow camera access to scan a QR wristband.'
          : 'The camera could not scan a QR code. Check permissions and try again.',
      )
    })

    return () => {
      void scanner.stop()
      scanner.destroy()
    }
  }, [onScan])

  return (
    <div className="space-y-2">
      <video
        aria-label="QR wristband camera preview"
        className="aspect-video w-full rounded-xl bg-stone-950 object-cover"
        playsInline
        ref={videoRef}
      />
      {error && (
        <p aria-live="polite" className="text-sm text-red-700" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
