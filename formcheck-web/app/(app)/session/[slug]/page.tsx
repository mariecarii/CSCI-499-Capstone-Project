import Link from 'next/link'
import { cookies } from 'next/headers'
import { notFound } from 'next/navigation'
import { getExercise } from '@/lib/exercises'
import { GUIDE_MODEL_COOKIE, guideUrlFor, parseGuideModel } from '@/lib/guide-model'
import GuideModelSwitch from '@/components/GuideModelSwitch'
import Camera from './Camera'
import PhotoFormCheck from '@/components/PhotoFormCheck'
import LinkModal from '@/components/LinkModal'

// [slug] in the folder name means this page handles /session/anything.
// The "anything" part arrives in params.slug.
export default async function SessionPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const exercise = getExercise(slug)
  if (!exercise) notFound()

  const model = parseGuideModel((await cookies()).get(GUIDE_MODEL_COOKIE)?.value)

  return (
    <>
      {/* div, not p: the pop-up inside holds lists and a form, which can't go inside a <p> */}
      <div className="row">
        <Link href="/exercises">Back to exercises</Link>
        {/* Setup tips and the MuscleWiki guide, in a pop-up so the camera stays the focus */}
        <LinkModal label="How to" title={`How to: ${exercise.name}`}>
          <h4>Before you start</h4>
          <p>{exercise.cameraTip}</p>
          <p>What FormCheck will check:</p>
          <ul>
            {exercise.formCues.map((cue) => (
              <li key={cue}>{cue}</li>
            ))}
          </ul>
          <h4>Demo</h4>
          <GuideModelSwitch current={model} />
          <p>
            <a href={guideUrlFor(exercise.guideUrl, model)} target="_blank" rel="noopener noreferrer">
              See {exercise.name} on MuscleWiki ↗
            </a>
          </p>
        </LinkModal>
      </div>
      <h1>{exercise.name}</h1>

      {/* The camera is the main thing on the page; everything else is in pop-ups or folded away */}
      <section>
        <Camera slug={exercise.slug} photoCheck={Boolean(exercise.photoCheck)} />
      </section>

      {/* Only exercises with a trained model (photoCheck in exercises.ts) get the photo check */}
      {exercise.photoCheck && (
        // Collapsed by default; click "Check a photo" to open it
        <details className="dropdown">
          <summary>Check a photo</summary>
          <p>{exercise.photoCheck}</p>
          <PhotoFormCheck exercise={exercise.slug} />
        </details>
      )}
    </>
  )
}
