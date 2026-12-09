'use client'
// 'use client' = this component runs in the BROWSER, because only the
// browser can access the webcam.

import { useEffect, useRef, useState } from 'react'
import type { NormalizedLandmark, PoseLandmarker } from '@mediapipe/tasks-vision'
import RepForm from './RepForm'
import { checkForm, type Result } from '@/components/PhotoFormCheck'
import { canDetectPosition, detectPosition, drawPose, type Reading } from '@/lib/pose'

// MediaPipe's browser files. The wasm version must match @mediapipe/tasks-vision in package.json.
const MEDIAPIPE_WASM = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.3.0/wasm'
// The lite model is fast enough to run on every frame of live video
// Sound effects in public/sounds (see the README there for the file names)
const COUNTDOWN_SOUND = '/sounds/countdown.mp3'
const SNAPSHOT_SOUND = '/sounds/snapshot.mp3'

// Plays a sound from the start. A missing file or a browser blocking audio is ignored.
function playSound(audio: HTMLAudioElement | null) {
  if (!audio) return
  audio.currentTime = 0
  audio.play().catch(() => {})
}

const POSE_MODEL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task'

// Countdown length the user can pick with the slider, in seconds
const COUNTDOWN_MIN = 0.1
const COUNTDOWN_MAX = 10
const COUNTDOWN_DEFAULT = 3
// Minimum gap between auto snapshots, so a short countdown can't fire twice in a row
const SNAPSHOT_GAP_MS = 2000
// Leaving the bottom position for longer than this cancels the countdown
const CANCEL_AFTER_MS = 500
// Run pose detection at most this often (ms), so slower devices keep up
const DETECT_EVERY_MS = 66
// Only draw pose points on a snapshot if they were detected this recently
const POSE_FRESH_MS = 300

// Draws the current video frame onto canvas, turned clockwise by rotation (0, 90, 180 or 270 degrees).
// Not mirrored: this is the frame MediaPipe and the model see.
function drawRotatedFrame(video: HTMLVideoElement, rotation: number, canvas: HTMLCanvasElement) {
  const sideways = rotation % 180 !== 0
  const w = sideways ? video.videoHeight : video.videoWidth
  const h = sideways ? video.videoWidth : video.videoHeight
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w
    canvas.height = h
  }
  const ctx = canvas.getContext('2d')!
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.translate(w / 2, h / 2)
  ctx.rotate((rotation * Math.PI) / 180)
  ctx.drawImage(video, -video.videoWidth / 2, -video.videoHeight / 2)
  ctx.setTransform(1, 0, 0, 1, 0, 0)
}

// Where the camera rotation is remembered between visits (people tend to set their phone up the same way)
const ROTATION_KEY = 'camera-rotation'

// One snapshot in the log. id never changes; the "Rep N" label comes from its position,
// so deleting an entry renumbers the rest to match the rep counter.
type LogEntry = { id: number; url: string; result?: Result; error?: string }

// The feedback line shown for a log entry
function entryText(e: LogEntry, photoCheck: boolean) {
  if (e.error) return `Error: ${e.error}`
  if (e.result) return e.result.feedback + (e.result.mock ? ' (test mode)' : '')
  return photoCheck ? 'Checking…' : 'Not graded (no model for this exercise)'
}

// Auto snapshot steps: wait for the bottom position → count down → snapshot → wait to come back up
type Phase = 'ready' | 'countdown' | 'wait-up'

// photoCheck = this exercise has a model in api.py, so a snapshot can be checked
export default function Camera({ slug, photoCheck = false }: { slug: string; photoCheck?: boolean }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const startedAtRef = useRef<number | null>(null)

  const [cameraOn, setCameraOn] = useState(false)
  const [seconds, setSeconds] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [reps, setReps] = useState(0)

  // Auto snapshot: only for exercises with both a model and a bottom-position detector
  const autoAvailable = photoCheck && canDetectPosition(slug)
  const [auto, setAuto] = useState(autoAvailable)
  const landmarkerRef = useRef<PoseLandmarker | null>(null)
  // Which landmarks MediaPipe joins with lines (PoseLandmarker.POSE_CONNECTIONS), saved when it loads
  const connectionsRef = useRef<{ start: number; end: number }[]>([])
  // Show what MediaPipe sees: skeleton over the video and on logged snapshots
  const [showPose, setShowPose] = useState(true)
  // What's shown on screen: the rotated, mirrored frame with the skeleton on top
  const viewRef = useRef<HTMLCanvasElement>(null)
  // Camera rotation, for phones standing upright. The loop reads the ref so rotating doesn't restart it.
  const [rotation, setRotation] = useState(0)
  const rotationRef = useRef(0)
  // Latest detection, used to draw the skeleton onto a snapshot
  const lastPoseRef = useRef<{ landmarks: NormalizedLandmark[]; reading: Reading; at: number } | null>(null)
  const [poseReady, setPoseReady] = useState(false)
  const [status, setStatus] = useState('')
  const [countdown, setCountdown] = useState<string | null>(null) // text shown over the video
  const [countdownSeconds, setCountdownSeconds] = useState(COUNTDOWN_DEFAULT)
  // The detection loop reads the setting from a ref, so moving the slider doesn't restart it
  const countdownSecondsRef = useRef(COUNTDOWN_DEFAULT)
  // What's typed in the seconds box; kept separate so half-typed values like "0." aren't overwritten
  const [countdownText, setCountdownText] = useState(String(COUNTDOWN_DEFAULT))

  // Sets the countdown from the slider or the text box: rounded to 0.1s and kept within the limits
  function changeCountdown(value: number) {
    const clamped = Math.min(COUNTDOWN_MAX, Math.max(COUNTDOWN_MIN, Math.round(value * 10) / 10))
    setCountdownSeconds(clamped)
    countdownSecondsRef.current = clamped
    return clamped
  }

  // Snapshots, newest first
  const [log, setLog] = useState<LogEntry[]>([])
  const nextIdRef = useRef(0)
  // Rep number shown for the entry at this position (oldest is Rep 1)
  const repNumber = (index: number) => log.length - index

  // Entry whose snapshot is open full size (looked up in the log so its feedback stays current)
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const expandedRef = useRef<HTMLDialogElement>(null)
  const settingsRef = useRef<HTMLDialogElement>(null)
  const expandedIndex = log.findIndex((e) => e.id === expandedId)
  const expanded = log[expandedIndex]

  function openSnapshot(id: number) {
    setExpandedId(id)
    expandedRef.current?.showModal()
  }

  // Removes a snapshot from the log and takes one off the rep counter
  function deleteEntry(id: number) {
    const entry = log.find((e) => e.id === id)
    if (!entry) return
    setLog((entries) => entries.filter((e) => e.id !== id))
    setReps((r) => Math.max(0, r - 1))
    if (expandedId === id) expandedRef.current?.close()
    URL.revokeObjectURL(entry.url)
  }

  function rotateCamera(degrees: number) {
    const next = (rotationRef.current + degrees + 360) % 360
    rotationRef.current = next
    setRotation(next)
    try {
      localStorage.setItem(ROTATION_KEY, String(next))
    } catch {}
  }

  // Load the saved rotation once the page is in the browser
  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(ROTATION_KEY))
      if ([90, 180, 270].includes(saved)) {
        rotationRef.current = saved
        // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage only exists in the browser
        setRotation(saved)
      }
    } catch {}
  }, [])

  // Timer: counts seconds while the camera is on
  useEffect(() => {
    if (!cameraOn) return
    const id = setInterval(() => {
      if (startedAtRef.current) setSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000))
    }, 1000)
    return () => clearInterval(id)
  }, [cameraOn])

  // Turn the camera off and free the pose model if the user leaves the page
  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((t) => t.stop())
      landmarkerRef.current?.close()
    },
    [],
  )

  // Pose detection runs when either feature that needs it is on
  const poseWanted = (autoAvailable && auto) || showPose

  // Load the MediaPipe pose model the first time it's needed with the camera on
  useEffect(() => {
    if (!poseWanted || !cameraOn || landmarkerRef.current) return
    let cancelled = false
    setStatus('Loading pose detection…')
    ;(async () => {
      try {
        // Imported here so the large MediaPipe bundle only loads when it's needed
        const { FilesetResolver, PoseLandmarker } = await import('@mediapipe/tasks-vision')
        const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM)
        const landmarker = await PoseLandmarker.createFromOptions(vision, {
          baseOptions: { modelAssetPath: POSE_MODEL, delegate: 'GPU' },
          runningMode: 'VIDEO',
          numPoses: 1,
        })
        if (cancelled) return landmarker.close()
        landmarkerRef.current = landmarker
        connectionsRef.current = PoseLandmarker.POSE_CONNECTIONS
        setPoseReady(true)
      } catch {
        if (!cancelled) setStatus('Could not load pose detection')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [poseWanted, cameraOn])

  // Runs on every video frame while the camera is on:
  // - draws the rotated frame, mirrored, onto the screen
  // - if pose detection is ready and wanted, runs MediaPipe on the rotated frame and draws the skeleton
  // - if auto snapshot is on, watches for the bottom of a rep, then counts down and takes one snapshot
  useEffect(() => {
    if (!cameraOn) return
    const detecting = poseWanted && poseReady
    const autoOn = detecting && autoAvailable && auto
    const video = videoRef.current!
    const view = viewRef.current!
    const viewCtx = view.getContext('2d')!
    const frameCanvas = document.createElement('canvas') // rotated, unmirrored frame for MediaPipe
    const landmarker = landmarkerRef.current
    let phase: Phase = 'ready'
    let countdownStart = 0
    let lastDownAt = 0
    let lastDetect = 0
    let lastSnapshotAt = -Infinity
    // Loaded once per run so they're ready to play instantly
    const countdownSound = new Audio(COUNTDOWN_SOUND)
    const snapshotSound = new Audio(SNAPSHOT_SOUND)
    let frame = 0

    // eslint-disable-next-line react-hooks/set-state-in-effect -- clears "Loading pose detection…" once detection starts
    if (detecting) setStatus('')

    function detect(now: number) {
      const landmarks = landmarker!.detectForVideo(frameCanvas, now).landmarks[0]
      const reading: Reading = landmarks
        ? detectPosition(slug, landmarks, frameCanvas.width, frameCanvas.height)
        : { position: 'unknown' }
      lastPoseRef.current = landmarks ? { landmarks, reading, at: now } : null
      if (!autoOn) return

      const position = reading.position
      if (position === 'down') lastDownAt = now

      // Waits out the gap after the last snapshot before starting a new countdown
      if (phase === 'ready' && position === 'down' && now - lastSnapshotAt >= SNAPSHOT_GAP_MS) {
        phase = 'countdown'
        countdownStart = now
        setStatus('Hold it…')
        playSound(countdownSound)
      } else if (phase === 'countdown') {
        if (now - lastDownAt > CANCEL_AFTER_MS) {
          // Left the position before the countdown finished
          phase = 'ready'
          setCountdown(null)
          setStatus('')
        } else {
          const total = countdownSecondsRef.current
          const left = total - (now - countdownStart) / 1000
          if (left > 0) {
            // Whole-second countdowns show 3, 2, 1; others show tenths (2.5, 2.4, …)
            setCountdown(Number.isInteger(total) ? String(Math.ceil(left)) : (Math.ceil(left * 10) / 10).toFixed(1))
          } else {
            phase = 'wait-up'
            lastSnapshotAt = now
            setCountdown(null)
            setStatus('Got it! Come back up for the next rep')
            playSound(snapshotSound)
            void takeSnapshot()
          }
        }
      } else if (phase === 'wait-up' && position === 'up') {
        phase = 'ready'
        setStatus('')
      }
    }

    function tick(now: number) {
      frame = requestAnimationFrame(tick)
      if (!video.videoWidth) return

      drawRotatedFrame(video, rotationRef.current, frameCanvas)
      if (detecting && now - lastDetect >= DETECT_EVERY_MS) {
        lastDetect = now
        detect(now)
      }

      // Screen: the frame mirrored like a selfie camera, then the skeleton (drawn mirrored to match)
      if (view.width !== frameCanvas.width || view.height !== frameCanvas.height) {
        view.width = frameCanvas.width
        view.height = frameCanvas.height
      }
      viewCtx.setTransform(-1, 0, 0, 1, view.width, 0)
      viewCtx.drawImage(frameCanvas, 0, 0)
      viewCtx.setTransform(1, 0, 0, 1, 0, 0)
      const pose = lastPoseRef.current
      if (showPose && pose && now - pose.at < POSE_FRESH_MS) {
        drawPose(viewCtx, pose.landmarks, pose.reading, connectionsRef.current, true)
      }
    }
    frame = requestAnimationFrame(tick)

    return () => {
      cancelAnimationFrame(frame)
      lastPoseRef.current = null
      setCountdown(null)
      setStatus('')
    }
    // takeSnapshot only uses refs, props and state setters, so it never goes stale
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [poseWanted, auto, showPose, cameraOn, poseReady, slug])

  // Takes a snapshot, adds it to the log, counts the rep, then grades it (if this exercise has a model).
  // Used by both auto snapshot and the Take snapshot button.
  async function takeSnapshot() {
    const shot = await captureFrame()
    if (!shot) return setError('Could not take snapshot')
    const { file, displayUrl } = shot
    const id = nextIdRef.current++
    setLog((entries) => [{ id, url: displayUrl }, ...entries])
    setReps((r) => r + 1)
    if (!photoCheck) return
    try {
      const graded = await checkForm(file, slug)
      setLog((entries) => entries.map((e) => (e.id === id ? { ...e, result: graded } : e)))
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Something went wrong'
      setLog((entries) => entries.map((e) => (e.id === id ? { ...e, error: message } : e)))
    }
  }

  async function startCamera() {
    setError(null)
    try {
      // Asks the user for camera permission the first time
      const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false })
      streamRef.current = stream
      videoRef.current!.srcObject = stream
      await videoRef.current!.play()
      startedAtRef.current = Date.now()
      setSeconds(0)
      setCameraOn(true)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start the camera')
    }
  }

  // Copies the current video frame (with the camera rotation applied) and returns two images:
  // - file: the plain, unmirrored frame that goes to the model
  // - displayUrl: mirrored like the screen, with the skeleton drawn on if showPose is on, for the log
  async function captureFrame(): Promise<{ file: File; displayUrl: string } | null> {
    const video = videoRef.current
    if (!video || !video.videoWidth) return null
    const toBlob = (c: HTMLCanvasElement) =>
      new Promise<Blob | null>((resolve) => c.toBlob(resolve, 'image/jpeg', 0.92))

    const frameCanvas = document.createElement('canvas')
    drawRotatedFrame(video, rotationRef.current, frameCanvas)
    const blob = await toBlob(frameCanvas)
    if (!blob) return null

    // Log image: the same frame flipped, then what MediaPipe saw on top
    const canvas = document.createElement('canvas')
    canvas.width = frameCanvas.width
    canvas.height = frameCanvas.height
    const ctx = canvas.getContext('2d')!
    ctx.setTransform(-1, 0, 0, 1, canvas.width, 0)
    ctx.drawImage(frameCanvas, 0, 0)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    const pose = lastPoseRef.current
    if (showPose && pose && performance.now() - pose.at < POSE_FRESH_MS) {
      drawPose(ctx, pose.landmarks, pose.reading, connectionsRef.current, true)
    }
    const displayBlob = (await toBlob(canvas)) ?? blob

    return {
      file: new File([blob], `${slug}-snapshot.jpg`, { type: 'image/jpeg' }),
      displayUrl: URL.createObjectURL(displayBlob),
    }
  }

  function stopCamera() {
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    // Detach the stream so the video doesn't keep showing the last frame
    if (videoRef.current) videoRef.current.srcObject = null
    setCameraOn(false)
  }

  return (
    <div className="camera-layout">
      <div className="stack">
        <div className="camera-top">
          <button type="button" onClick={() => settingsRef.current?.showModal()}>
            Camera Settings
          </button>
        </div>

        {/* Fixed box for the feed, so the page doesn't jump when the camera turns on or off */}
        <div className="camera-box">
          {/* The video is only the source; the canvas shows it rotated and mirrored, with the skeleton */}
          <video ref={videoRef} className="camera-source" playsInline muted />
          <canvas ref={viewRef} className="camera-view" hidden={!cameraOn} />
          {!cameraOn && <span>Camera is off</span>}
          {countdown !== null && <span className="countdown">{countdown}</span>}
          {/* Timer and status ("Hold it…", "Loading pose detection…") sit on top of the video */}
          {cameraOn && <span className="camera-timer">{seconds}s</span>}
          {cameraOn && status && <span className="camera-status">{status}</span>}
        </div>

        <div className="camera-controls">
          {cameraOn ? (
            <button onClick={stopCamera}>Stop camera</button>
          ) : (
            <button onClick={startCamera}>Start camera</button>
          )}
          <button onClick={() => void takeSnapshot()} disabled={!cameraOn}>
            Take snapshot
          </button>
        </div>
        {error && <p>Error: {error}</p>}

        <RepForm
          slug={slug}
          durationSeconds={seconds}
          goodReps={log.filter((e) => e.result?.verdict === 'good').length}
          badReps={log.filter((e) => e.result?.verdict === 'bad').length}
          reps={reps}
          onRepsChange={setReps}
        />
      </div>

      {/* Log of snapshots, newest first */}
      <aside className="rep-log">
        <h3>Rep log</h3>
        {log.length === 0 && <p className="card-meta">Snapshots show up here.</p>}
        {log.map((e, i) => (
          <div key={e.id} className="rep-entry">
            <button type="button" className="rep-thumb" onClick={() => openSnapshot(e.id)} aria-label={`Enlarge rep ${repNumber(i)}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- local snapshot from the user's camera */}
              <img src={e.url} alt={`Rep ${repNumber(i)}`} />
            </button>
            <div className="rep-text">
              <strong>Rep {repNumber(i)}</strong>
              <p className="card-meta">{entryText(e, photoCheck)}</p>
            </div>
            <button type="button" className="rep-delete" onClick={() => deleteEntry(e.id)} aria-label={`Delete rep ${repNumber(i)}`} title="Delete rep">
              ✕
            </button>
          </div>
        ))}
      </aside>

      {/* Camera options. Closes with Esc or clicking outside it. */}
      <dialog
        ref={settingsRef}
        className="modal"
        aria-label="Camera Settings"
        onClick={(e) => e.target === e.currentTarget && settingsRef.current?.close()}
      >
        <h3>Camera Settings</h3>
        <div className="stack">
          {/* For phones standing upright: turn the picture so the body is the right way round */}
          <div className="row">
            <span>Rotate camera:</span>
            <button type="button" onClick={() => rotateCamera(-90)}>
              Left
            </button>
            <button type="button" onClick={() => rotateCamera(90)}>
              Right
            </button>
            <span>{rotation}°</span>
          </div>
          <label>
            <input type="checkbox" checked={showPose} onChange={(e) => setShowPose(e.target.checked)} /> Show what
            MediaPipe sees
          </label>
          {autoAvailable && (
            <label>
              <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Auto Snapshot
            </label>
          )}
          {autoAvailable && auto && (
            <div className="row">
              <label htmlFor="countdown-seconds">Countdown:</label>
              <input
                type="range"
                aria-label="Countdown slider"
                min={COUNTDOWN_MIN}
                max={COUNTDOWN_MAX}
                step={0.1}
                value={countdownSeconds}
                onChange={(e) => setCountdownText(String(changeCountdown(Number(e.target.value))))}
              />
              {/* Type a time; it applies as soon as it's a valid number, and snaps into range when you leave the box */}
              <input
                id="countdown-seconds"
                type="number"
                min={COUNTDOWN_MIN}
                max={COUNTDOWN_MAX}
                step={0.1}
                value={countdownText}
                style={{ width: 70 }}
                onChange={(e) => {
                  setCountdownText(e.target.value)
                  const value = Number(e.target.value)
                  if (e.target.value !== '' && value >= COUNTDOWN_MIN && value <= COUNTDOWN_MAX) changeCountdown(value)
                }}
                onBlur={() => {
                  const value = Number(countdownText)
                  setCountdownText(String(countdownText === '' || Number.isNaN(value) ? countdownSeconds : changeCountdown(value)))
                }}
              />
              <span>seconds</span>
            </div>
          )}
        </div>
      </dialog>

      {/* Full-size snapshot. Closes with Esc, the Close button, or clicking outside the image. */}
      <dialog
        ref={expandedRef}
        className="modal snapshot-modal"
        onClose={() => setExpandedId(null)}
        onClick={(e) => e.target === e.currentTarget && expandedRef.current?.close()}
      >
        {expanded && (
          <div className="stack">
            {/* Mirrored like the live video (with the skeleton if it was on); the photo sent to the model is not */}
            {/* eslint-disable-next-line @next/next/no-img-element -- local snapshot from the user's camera */}
            <img src={expanded.url} alt={`Rep ${repNumber(expandedIndex)}, full size`} />
            <p>
              <strong>Rep {repNumber(expandedIndex)}:</strong> {entryText(expanded, photoCheck)}
            </p>
            <p className="row">
              <button type="button" onClick={() => expandedRef.current?.close()}>
                Close
              </button>
              <button type="button" onClick={() => deleteEntry(expanded.id)}>
                Delete rep
              </button>
            </p>
          </div>
        )}
      </dialog>
    </div>
  )
}
