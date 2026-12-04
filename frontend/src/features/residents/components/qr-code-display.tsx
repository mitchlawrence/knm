import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

interface QrCodeDisplayProps {
  payload: string
}

export default function QrCodeDisplay({ payload }: QrCodeDisplayProps) {
  const [image, setImage] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true

    void QRCode.toDataURL(payload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 256,
      color: { dark: '#2b1119', light: '#ffffff' },
    })
      .then((dataUrl) => {
        if (active) {
          setImage(dataUrl)
          setError('')
        }
      })
      .catch(() => {
        if (active) {
          setError('The QR code could not be rendered.')
        }
      })

    return () => {
      active = false
    }
  }, [payload])

  if (error) {
    return <p className="text-sm text-red-700" role="alert">{error}</p>
  }

  if (!image) {
    return <p className="text-sm text-stone-600">Preparing QR code...</p>
  }

  return (
    <img
      alt="Opaque resident QR wristband credential"
      className="h-64 w-64 rounded-xl border border-stone-200 bg-white p-2"
      src={image}
    />
  )
}
