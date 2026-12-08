// Receives the uploaded photo from the browser and forwards it to the
// teammates' Python server (api.py → POST /upload).
// proxy.ts already blocks signed-out users.

const MAX_BYTES = 8 * 1024 * 1024 // 8 MB

export async function POST(request: Request) {
  const form = await request.formData()
  const file = form.get('image')

  // Check the upload on the server: never trust the browser
  if (!(file instanceof File)) return Response.json({ error: 'No image uploaded' }, { status: 400 })
  if (!file.type.startsWith('image/')) return Response.json({ error: 'That file is not an image' }, { status: 415 })
  if (file.size > MAX_BYTES) return Response.json({ error: 'Image is too large (max 8 MB)' }, { status: 413 })

  // Mock mode: build and test the page without the Python server running
  if (!process.env.FASTAPI_URL) {
    return Response.json({ feedback: 'Good squat! Your form looks correct.', mock: true })
  }

  // api.py expects a multipart upload with the field name "file"
  const out = new FormData()
  out.append('file', file, file.name)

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
    return Response.json({ feedback })
  } catch {
    return Response.json({ error: 'Model server is not running' }, { status: 502 })
  }
}
