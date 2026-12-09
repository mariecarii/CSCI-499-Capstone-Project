// Decides from MediaPipe pose landmarks whether someone is at the bottom of a rep.
// Uses the same joint angles as the Python models (ml_algo_code.py, pushup_ml.py).

import type { NormalizedLandmark } from '@mediapipe/tasks-vision'

// 'down' = in the bottom position, 'up' = back at the top, 'unknown' = in between or can't see the joints
export type Position = 'down' | 'up' | 'unknown'

// What a detector measured on one frame: the position, plus the joint angle it used (for drawing on screen).
// at = where that joint is, 0-1 of the frame like MediaPipe landmarks.
export type Reading = { position: Position; label?: string; angle?: number; at?: Point }

// MediaPipe landmark indices for each side of the body
const LEFT = { shoulder: 11, elbow: 13, wrist: 15, hip: 23, knee: 25, ankle: 27 }
const RIGHT = { shoulder: 12, elbow: 14, wrist: 16, hip: 24, knee: 26, ankle: 28 }
type Joint = keyof typeof LEFT

const MIN_VISIBILITY = 0.5

// Thresholds in degrees. The gap between "down" and "up" stops shaky readings from flipping back and forth.
const SQUAT_KNEE_DOWN = 110 // knee bent at or below this = bottom of squat
const SQUAT_KNEE_UP = 150 // knee straighter than this = standing
const PUSHUP_ELBOW_DOWN = 100 // elbows bent at or below this = bottom of push-up
const PUSHUP_ELBOW_UP = 150 // arms straighter than this = top of push-up
const PUSHUP_MAX_TILT = 35 // shoulder-to-ankle line within this of horizontal = in plank, not standing

type Point = { x: number; y: number }

// Angle at b (in degrees) made by points a-b-c
function angle(a: Point, b: Point, c: Point) {
  const v1 = { x: a.x - b.x, y: a.y - b.y }
  const v2 = { x: c.x - b.x, y: c.y - b.y }
  const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y))
  return (Math.acos(Math.min(1, Math.max(-1, cos))) * 180) / Math.PI
}

// Picks the side facing the camera (the more visible one) and returns its joints in pixels,
// or null if any needed joint isn't clearly visible.
// Landmarks are 0-1 of the frame, so they're scaled by width/height to get true angles.
function sidePoints(lm: NormalizedLandmark[], joints: Joint[], width: number, height: number) {
  const score = (side: typeof LEFT) => joints.reduce((sum, j) => sum + (lm[side[j]]?.visibility ?? 0), 0)
  const side = score(LEFT) >= score(RIGHT) ? LEFT : RIGHT
  const points = {} as Record<Joint, Point>
  for (const j of joints) {
    const p = lm[side[j]]
    if (!p || (p.visibility ?? 0) < MIN_VISIBILITY) return null
    points[j] = { x: p.x * width, y: p.y * height }
  }
  return { points, raw: (j: Joint) => lm[side[j]] }
}

function squatPosition(lm: NormalizedLandmark[], width: number, height: number): Reading {
  const side = sidePoints(lm, ['hip', 'knee', 'ankle'], width, height)
  if (!side) return { position: 'unknown' }
  const p = side.points
  const knee = angle(p.hip, p.knee, p.ankle)
  const reading = { label: 'Knee', angle: knee, at: side.raw('knee') }
  if (knee <= SQUAT_KNEE_DOWN) return { position: 'down', ...reading }
  if (knee >= SQUAT_KNEE_UP) return { position: 'up', ...reading }
  return { position: 'unknown', ...reading }
}

function pushupPosition(lm: NormalizedLandmark[], width: number, height: number): Reading {
  const side = sidePoints(lm, ['shoulder', 'elbow', 'wrist', 'ankle'], width, height)
  if (!side) return { position: 'unknown' }
  const p = side.points
  const elbow = angle(p.shoulder, p.elbow, p.wrist)
  // How far the body line is from horizontal: ~0 in a plank, ~90 standing
  const tilt = (Math.atan2(Math.abs(p.ankle.y - p.shoulder.y), Math.abs(p.ankle.x - p.shoulder.x)) * 180) / Math.PI
  const reading = { label: 'Elbow', angle: elbow, at: side.raw('elbow') }
  if (tilt > PUSHUP_MAX_TILT) return { position: 'unknown', ...reading, label: 'Not in plank · Elbow' }
  if (elbow <= PUSHUP_ELBOW_DOWN) return { position: 'down', ...reading }
  if (elbow >= PUSHUP_ELBOW_UP) return { position: 'up', ...reading }
  return { position: 'unknown', ...reading }
}

// Exercises that can detect the bottom of a rep, keyed by slug
const DETECTORS: Record<string, (lm: NormalizedLandmark[], width: number, height: number) => Reading> = {
  squats: squatPosition,
  'push-up': pushupPosition,
}

export function canDetectPosition(slug: string) {
  return Object.hasOwn(DETECTORS, slug)
}

export function detectPosition(slug: string, lm: NormalizedLandmark[], width: number, height: number): Reading {
  return DETECTORS[slug]?.(lm, width, height) ?? { position: 'unknown' }
}

// Colour of the angle label for each position
const POSITION_COLORS: Record<Position, string> = { down: '#22c55e', up: '#ffffff', unknown: '#facc15' }

// Draws what MediaPipe sees onto a canvas: the skeleton, the joints, and the angle being measured.
// mirror = flip left/right to match the mirrored video. Text is drawn normally so it stays readable.
// connections = PoseLandmarker.POSE_CONNECTIONS (which landmarks to join with lines).
export function drawPose(
  ctx: CanvasRenderingContext2D,
  lm: NormalizedLandmark[],
  reading: Reading,
  connections: { start: number; end: number }[],
  mirror: boolean,
) {
  const { width, height } = ctx.canvas
  const px = (p: { x: number; y: number }) => ({ x: (mirror ? 1 - p.x : p.x) * width, y: p.y * height })
  const seen = (p?: NormalizedLandmark) => p && (p.visibility ?? 0) >= MIN_VISIBILITY
  const scale = Math.max(1, width / 640) // thicker lines on bigger frames

  ctx.lineWidth = 3 * scale
  ctx.strokeStyle = '#00e5ff'
  for (const { start, end } of connections) {
    if (!seen(lm[start]) || !seen(lm[end])) continue
    const a = px(lm[start])
    const b = px(lm[end])
    ctx.beginPath()
    ctx.moveTo(a.x, a.y)
    ctx.lineTo(b.x, b.y)
    ctx.stroke()
  }

  ctx.fillStyle = '#ffffff'
  for (const p of lm) {
    if (!seen(p)) continue
    const { x, y } = px(p)
    ctx.beginPath()
    ctx.arc(x, y, 4 * scale, 0, 2 * Math.PI)
    ctx.fill()
  }

  // Angle label next to the measured joint, coloured by position (green = bottom of the rep)
  if (reading.angle !== undefined && reading.at) {
    const { x, y } = px(reading.at)
    const text = `${reading.label} ${Math.round(reading.angle)}°`
    ctx.font = `bold ${16 * scale}px sans-serif`
    const w = ctx.measureText(text).width
    ctx.fillStyle = 'rgba(0, 0, 0, 0.6)'
    ctx.fillRect(x + 10 * scale, y - 14 * scale, w + 8 * scale, 20 * scale)
    ctx.fillStyle = POSITION_COLORS[reading.position]
    ctx.fillText(text, x + 14 * scale, y + 2 * scale)
  }
}
