-- Run once: Supabase dashboard -> SQL Editor -> New query -> paste -> Run

-- How many of the workout's snapshotted reps the model graded good or bad.
-- Reps that weren't graded (no model, no person detected, server error) count in neither.
alter table public.workouts
  add column if not exists good_reps integer not null default 0 check (good_reps >= 0),
  add column if not exists bad_reps  integer not null default 0 check (bad_reps >= 0);
