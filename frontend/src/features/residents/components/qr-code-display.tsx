import { Download, Printer } from 'lucide-react'
import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

interface QrCodeDisplayProps {
  payload: string
  residentLabel: string
}

export default function QrCodeDisplay({ payload, residentLabel }: QrCodeDisplayProps) {
  const [qrResult, setQrResult] = useState<{ payload: string; image: string } | null>(null)
  const [qrError, setQrError] = useState<{ payload: string; message: string } | null>(null)
  const [actionError, setActionError] = useState<{ payload: string; message: string } | null>(null)
  const image = qrResult?.payload === payload ? qrResult.image : ''
  const error = qrError?.payload === payload ? qrError.message : ''
  const currentActionError = actionError?.payload === payload ? actionError.message : ''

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
          setQrResult({ payload, image: dataUrl })
          setQrError(null)
        }
      })
      .catch(() => {
        if (active) {
          setQrError({ payload, message: 'The QR code could not be rendered.' })
        }
      })

    return () => {
      active = false
    }
  }, [payload])

  function downloadQrCode() {
    if (!image) return

    const safeLabel =
      residentLabel
        .normalize('NFKD')
        .replace(/[^A-Za-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'resident'
    const link = document.createElement('a')
    link.href = image
    link.download = `knm-${safeLabel}-qr.png`
    link.style.position = 'fixed'
    link.style.left = '-10000px'
    link.style.top = '0'
    link.setAttribute('aria-hidden', 'true')
    document.body.append(link)
    link.click()
    link.remove()
  }

  function printQrCode() {
    if (!image) return

    setActionError(null)
    const printWindow = window.open('', '_blank')

    if (!printWindow) {
      setActionError({
        payload,
        message: 'Allow pop-ups to open the print view, then try again.',
      })
      return
    }

    printWindow.opener = null
    const printDocument = printWindow.document
    const title = printDocument.createElement('title')
    const style = printDocument.createElement('style')
    const heading = printDocument.createElement('h1')
    const label = printDocument.createElement('p')
    const qrImage = printDocument.createElement('img')
    const content = printDocument.createElement('main')

    title.textContent = 'Resident QR wristband'
    style.textContent =
      'body{font-family:Arial,sans-serif;text-align:center;padding:24px;color:#2b1119}img{width:320px;height:320px;image-rendering:pixelated}h1{font-size:20px}p{font-size:14px}@media print{body{padding:0}}'
    heading.textContent = 'Kanlungan ni Maria'
    label.textContent = `Resident QR wristband · ${residentLabel}`
    qrImage.alt = 'Opaque resident QR wristband credential'
    qrImage.onload = () => {
      printWindow.focus()
      printWindow.print()
    }
    qrImage.onerror = () => {
      setActionError({ payload, message: 'The QR code could not be prepared for printing.' })
      printWindow.close()
    }
    content.append(heading, label, qrImage)
    printDocument.head.replaceChildren(title, style)
    printDocument.body.replaceChildren(content)
    qrImage.src = image
  }

  if (error) {
    return <p aria-live="polite" className="text-sm text-red-700" role="alert">{error}</p>
  }

  if (!image) {
    return <p className="text-sm text-stone-600">Preparing QR code...</p>
  }

  return (
    <div className="space-y-3">
      <img
        alt="Opaque resident QR wristband credential"
        className="h-64 w-64 rounded-xl border border-stone-200 bg-white p-2"
        src={image}
      />
      {currentActionError && (
        <p aria-live="polite" className="text-sm text-red-700" role="alert">{currentActionError}</p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          className="inline-flex min-h-9 items-center gap-2 rounded-md border border-[#dfcccc] px-3 text-sm font-semibold text-wine-900"
          onClick={downloadQrCode}
          type="button"
        >
          <Download size={15} /> Download QR PNG
        </button>
        <button
          className="inline-flex min-h-9 items-center gap-2 rounded-md bg-[#78002f] px-3 text-sm font-semibold text-white"
          onClick={printQrCode}
          type="button"
        >
          <Printer size={15} /> Print QR
        </button>
      </div>
    </div>
  )
}
