'use server'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getExercise } from '@/lib/exercises'

export async function saveWorkout(formData: FormData) {
  const exercise = formData.get('exercise') as string
  const reps = Number(formData.get('reps'))
  const durationSeconds = Number(formData.get('duration_seconds'))
  const goodReps = Number(formData.get('good_reps'))
  const badReps = Number(formData.get('bad_reps'))

  // Never trust form data: check it on the server
  if (!getExercise(exercise)) redirect('/exercises')
  if (!Number.isInteger(reps) || reps < 0) redirect(`/session/${exercise}`)

  // Whole, non-negative counts only; anything else (or missing) is saved as 0
  const count = (n: number) => (Number.isInteger(n) && n >= 0 ? n : 0)

  const supabase = await createClient()

  // user_id is filled in by the database (default auth.uid()).
  // Row Level Security rejects the insert if it's not the signed-in user.
  const { error } = await supabase.from('workouts').insert({
    exercise,
    reps,
    duration_seconds: Number.isFinite(durationSeconds) ? Math.max(0, Math.round(durationSeconds)) : 0,
    good_reps: count(goodReps),
    bad_reps: count(badReps),
  })
  if (error) throw new Error(error.message)

  redirect('/history')
}
