// Receives the uploaded photo from the browser and forwards it to the
// teammates' Python server (api.py → POST /upload).
// proxy.ts already blocks signed-out users.

const MAX_BYTES = 8 * 1024 * 1024 // 8 MB

// Exercises api.py has a model for, and the reply used in mock mode
const MOCK_FEEDBACK: Record<string, string> = {
  squats: 'Good squat! Your form looks correct.',
  'push-up': 'Good push-up! Your form looks correct.',
}

// api.py only sends back text, so the verdict is worked out from it:
// "Good …" = good form, these messages = the model couldn't grade the photo, anything else = bad form.
// Keep NOT_GRADED in sync with the early returns in run_on_upload.py and pushup_ml.py.
const NOT_GRADED = [
  'Image file not found.',
  'Invalid image file.',
  'No person detected in the image.',
  'Unable to determine squat form.',
  "This doesn't look like a push-up.",
]
function verdictFor(feedback: string): 'good' | 'bad' | null {
  if (feedback.startsWith('Good')) return 'good'
  if (NOT_GRADED.some((m) => feedback.startsWith(m))) return null
  return 'bad'
}

export async function POST(request: Request) {
  const form = await request.formData()
  const file = form.get('image')
  const exercise = String(form.get('exercise') ?? 'squats')

  // Check the upload on the server: never trust the browser
  if (!Object.hasOwn(MOCK_FEEDBACK, exercise)) return Response.json({ error: 'No photo check for this exercise' }, { status: 400 })
  if (!(file instanceof File)) return Response.json({ error: 'No image uploaded' }, { status: 400 })
  if (!file.type.startsWith('image/')) return Response.json({ error: 'That file is not an image' }, { status: 415 })
  if (file.size > MAX_BYTES) return Response.json({ error: 'Image is too large (max 8 MB)' }, { status: 413 })

  // Mock mode: build and test the page without the Python server running
  if (!process.env.FASTAPI_URL) {
    return Response.json({ feedback: MOCK_FEEDBACK[exercise], verdict: 'good', mock: true })
  }

  // api.py expects a multipart upload with the photo in "file"
  // and the exercise slug in "exercise" (it picks the model from that)
  const out = new FormData()
  out.append('file', file, file.name)
  out.append('exercise', exercise)

  try {
    const res = await fetch(`${process.env.FASTAPI_URL}/upload`, {
      method: 'POST',
      body: out,
      cache: 'no-store',
    })
    if (!res.ok) return Response.json({ error: `Model server error (${res.status})` }, { status: 502 })

    // api.py answers with plain text, e.g. "Good squat! Your form looks correct."
    // or "No person detected in the image."
    const feedback = (await res.text()).trim()
    return Response.json({ feedback, verdict: verdictFor(feedback) })
  } catch {
    return Response.json({ error: 'Model server is not running' }, { status: 502 })
  }
}
