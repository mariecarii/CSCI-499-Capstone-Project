'use client'
// Runs in the browser: picks a photo, shows a preview, sends it, shows the feedback.

import { useState } from 'react'

type Result = { feedback: string; mock?: boolean }

export default function PhotoFormCheck() {
  const [preview, setPreview] = useState<string | null>(null)
  const [result, setResult] = useState<Result | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setLoading(true)
    setError(null)
    setResult(null)
    try {
      // FormData sends the file the same way a normal form upload would
      const res = await fetch('/api/form-check-image', { method: 'POST', body: new FormData(e.currentTarget) })
      const data = await res.json()
      if (!res.ok) setError(data.error ?? 'Something went wrong')
      else setResult(data)
    } catch {
      setError('Could not reach the server')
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
          const file = e.target.files?.[0]
          setResult(null)
          setError(null)
          setPreview(file ? URL.createObjectURL(file) : null) // local preview, nothing uploaded yet
        }}
      />
      {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the user's own file */}
      {preview && <img src={preview} alt="Your squat photo" style={{ maxWidth: '100%' }} />}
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
