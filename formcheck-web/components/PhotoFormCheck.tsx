'use client'
// Runs in the browser: picks a photo, shows a preview, sends it, shows the feedback.

import { useState } from 'react'

// verdict: 'good' or 'bad' form, or null when the model couldn't grade the photo
export type Result = { feedback: string; verdict?: 'good' | 'bad' | null; mock?: boolean }

// Sends a photo to the model (through our API route) and returns its feedback.
// Also used by the camera snapshot on the session page.
export async function checkForm(image: File, exercise: string): Promise<Result> {
  const body = new FormData()
  body.set('image', image)
  body.set('exercise', exercise)
  let res: Response
  let data
  try {
    res = await fetch('/api/form-check-image', { method: 'POST', body })
    data = await res.json()
  } catch {
    throw new Error('Could not reach the server')
  }
  if (!res.ok) throw new Error(data.error ?? 'Something went wrong')
  return data
}

// Draws the photo turned by `degrees` (a multiple of 90) and returns it as a new JPEG file.
// Phone videos/photos of push-ups are often portrait, but the model expects the body horizontal.
async function rotateImage(file: File, degrees: number): Promise<File> {
  const bitmap = await createImageBitmap(file)
  const sideways = degrees % 180 !== 0
  const canvas = document.createElement('canvas')
  canvas.width = sideways ? bitmap.height : bitmap.width
  canvas.height = sideways ? bitmap.width : bitmap.height
  const ctx = canvas.getContext('2d')!
  ctx.translate(canvas.width / 2, canvas.height / 2)
  ctx.rotate((degrees * Math.PI) / 180)
  ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2)
  bitmap.close()
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not rotate image'))), 'image/jpeg', 0.92),
  )
  return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
}

// exercise = the slug (squats, push-up); api.py uses it to pick the model
export default function PhotoFormCheck({ exercise }: { exercise: string }) {
  const [file, setFile] = useState<File | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [rotation, setRotation] = useState(0) // degrees clockwise: 0, 90, 180, 270
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  // Turn the photo 90° and refresh the preview so it shows exactly what will be sent
  async function rotateBy(degrees: number) {
    if (!file) return
    const next = (rotation + degrees) % 360
    setRotation(next)
    setResult(null)
    if (preview) URL.revokeObjectURL(preview)
    setPreview(URL.createObjectURL(next === 0 ? file : await rotateImage(file, next)))
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setResult(null)
    try {
      if (!file) return
      // Send the rotated photo instead of the original if the user turned it
      setResult(await checkForm(rotation !== 0 ? await rotateImage(file, rotation) : file, exercise))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setLoading(false)
    }
  }

  return (
    <form onSubmit={onSubmit} className="stack" style={{ maxWidth: 420 }}>
      <input
        type="file"
        name="image"
        accept="image/*"
        required
        onChange={(e) => {
          const picked = e.target.files?.[0] ?? null
          setResult(null)
          setError(null)
          setRotation(0)
          setFile(picked)
          if (preview) URL.revokeObjectURL(preview)
          setPreview(picked ? URL.createObjectURL(picked) : null) // local preview, nothing uploaded yet
        }}
      />
      {preview && (
        // Fixed-height box so rotating between portrait and landscape doesn't resize the page;
        // objectFit: contain scales the photo to fit either way
        <div style={{ width: '100%', height: 320, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the user's own file */}
          <img src={preview} alt="Your photo" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
        </div>
      )}
      {file && (
        <div style={{ display: 'flex', gap: 8 }}>
          <button type="button" onClick={() => rotateBy(270)} disabled={loading}>
            ⟲ Rotate left
          </button>
          <button type="button" onClick={() => rotateBy(90)} disabled={loading}>
            Rotate right ⟳
          </button>
        </div>
      )}
      <button type="submit" disabled={loading}>
        {/* The model server can take a few seconds per photo */}
        {loading ? 'Checking… (this can take a few seconds)' : 'Check my form'}
      </button>

      {error && <p>Error: {error}</p>}
      {result && (
        <p>
          <strong>{result.feedback}</strong>
          {result.mock ? ' (test mode)' : ''}
        </p>
      )}
    </form>
  )
}
