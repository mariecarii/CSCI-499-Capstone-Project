import { saveWorkout } from './actions'

// Rep entry: saves the set to history. Auto snapshot counts reps into it, and you can still edit it by hand.
// durationSeconds comes from the camera timer; goodReps/badReps from the graded snapshots in the rep log.
export default function RepForm({
  slug,
  durationSeconds = 0,
  goodReps = 0,
  badReps = 0,
  reps,
  onRepsChange,
}: {
  slug: string
  durationSeconds?: number
  goodReps?: number
  badReps?: number
  reps: number
  onRepsChange: (reps: number) => void
}) {
  return (
    <form action={saveWorkout} className="row">
      <input type="hidden" name="exercise" value={slug} />
      <input type="hidden" name="duration_seconds" value={durationSeconds} />
      <input type="hidden" name="good_reps" value={goodReps} />
      <input type="hidden" name="bad_reps" value={badReps} />
      <label>
        Reps:{' '}
        <input
          name="reps"
          type="number"
          min={0}
          value={reps}
          onChange={(e) => onRepsChange(Math.max(0, Number(e.target.value) || 0))}
          required
        />
      </label>
      <button type="submit">Save workout</button>
    </form>
  )
}
