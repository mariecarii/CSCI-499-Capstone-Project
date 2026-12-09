import Link from 'next/link'
import { cookies } from 'next/headers'
import { EXERCISES, REGION_LABELS } from '@/lib/exercises'
import { GUIDE_MODEL_COOKIE, guideUrlFor, parseGuideModel } from '@/lib/guide-model'
import GuideModelSwitch from '@/components/GuideModelSwitch'

const FILTERS = ['all', 'upper', 'lower'] as const
type Filter = (typeof FILTERS)[number]

export default async function ExercisesPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>
}) {
  // The filter lives in the URL (/exercises?filter=upper), so it survives a refresh
  const { filter: raw } = await searchParams
  const filter: Filter = FILTERS.includes(raw as Filter) ? (raw as Filter) : 'all'

  const list = filter === 'all' ? EXERCISES : EXERCISES.filter((e) => e.region === filter)
  // photoCheck is only set when api.py has a model, so those are the ones you can start
  const ready = list.filter((e) => e.photoCheck)
  const comingSoon = list.filter((e) => !e.photoCheck)

  const model = parseGuideModel((await cookies()).get(GUIDE_MODEL_COOKIE)?.value)

  return (
    <>
      <h1>Exercises</h1>

      <p className="row">
        Filter:
        <Link href="/exercises">{filter === 'all' ? <strong>All</strong> : 'All'}</Link>
        <Link href="/exercises?filter=upper">
          {filter === 'upper' ? <strong>{REGION_LABELS.upper}</strong> : REGION_LABELS.upper}
        </Link>
        <Link href="/exercises?filter=lower">
          {filter === 'lower' ? <strong>{REGION_LABELS.lower}</strong> : REGION_LABELS.lower}
        </Link>
      </p>

      <GuideModelSwitch current={model} />

      <div className="card-grid">
        {ready.map((e) => (
          <div key={e.slug} className="card">
            <h2 className="card-title">{e.name}</h2>
            <p className="card-meta">{REGION_LABELS[e.region]}</p>
            {e.description && <p className="card-desc">{e.description}</p>}
            <a href={guideUrlFor(e.guideUrl, model)} target="_blank" rel="noopener noreferrer" className="card-meta">
              How to (MuscleWiki)
            </a>
            {/* Small arrow in the corner opens this exercise's page */}
            <Link href={`/session/${e.slug}`} className="card-arrow" aria-label={`Start ${e.name}`}>
              ➤
            </Link>
          </div>
        ))}
      </div>

      {/* Exercises without a model yet: listed, but can't be started */}
      {comingSoon.length > 0 && (
        <>
          <h2>Coming soon</h2>
          <div className="card-grid">
            {comingSoon.map((e) => (
              <div key={e.slug} className="card card-soon">
                <h2 className="card-title">{e.name}</h2>
                <p className="card-meta">{REGION_LABELS[e.region]}</p>
                <a href={guideUrlFor(e.guideUrl, model)} target="_blank" rel="noopener noreferrer" className="card-meta">
                  How to (MuscleWiki)
                </a>
              </div>
            ))}
          </div>
        </>
      )}
    </>
  )
}

