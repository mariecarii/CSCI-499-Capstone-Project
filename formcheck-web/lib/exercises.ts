// Every exercise the app knows about. Add new ones here.

export type BodyRegion = 'upper' | 'lower'

export type Exercise = {
  slug: string // used in the URL: /session/pull-ups
  name: string
  region: BodyRegion
  description: string
  cameraTip: string //tells where to stand for post detection
  formCues: string[] // what formcheck will check during the set
  guideUrl: string // MuscleWiki page that shows how to do the exercise
  photoCheck?: string // only set when api.py has a model for it: what photo to upload
}

export const EXERCISES: Exercise[] = [
  {
    slug: 'squats',
    name: 'Squats',
    region: 'lower',
    description: 'Have your feet shoulder-width apart and bend your knees. Press hips back and stop movement once the hip joint is slightly lower than the knees. Then push up to reset back to initial position.',
    cameraTip: 'Stand sideways to the camera with head and feet in frame',
    formCues: [
      'Keep chest up so your back stays straight',
      'Keep heels flat on the floor'
    ],
    guideUrl: 'https://musclewiki.com/exercise/bodyweight-squat',
    photoCheck: 'Upload a side-view photo taken at the bottom of your squat, with your whole body in frame.',
  },

  {
    slug: 'pull-ups',
    name: 'Pull-ups',
    region: 'upper',
    description: 'Hang from a bar with straight arms, then pull inwards until your chin clears the bar. Lower with control.',
    cameraTip: 'Face the camera far enough back with your hands on the bar and your hips in frame',
    formCues: [
      'Start each rep with straight arms.', 
      'Pull until your chin clears the bar'
    ],
    guideUrl: 'https://musclewiki.com/exercise/pull-ups',
  },

  {
    slug: 'push-up',
    name: 'Push up',
    region: 'upper',
    description: 'Start in a plank with your hands under your shoulders. Lower your chest until it is close to the floor, then push back up to straight arms.',
    cameraTip: 'Set the camera to your side, low to the floor, with your head and feet in frame',
    formCues: [
      'Keep your body in a straight line: no sagging or raised hips',
      'Lower your chest close to the floor'
    ],
    guideUrl: 'https://musclewiki.com/exercise/push-up',
    photoCheck: 'Upload a side-view photo taken at the bottom of your push-up, with your whole body in frame.',
  },

  {
    slug: 'dumbbell-calf-raise',
    name: 'Dumbbell calf raise',
    region: 'lower',
    description: '',
    cameraTip: '',
    formCues: [''],
    guideUrl: 'https://musclewiki.com/exercise/dumbbell-calf-raise',
  },

  {
    slug: 'dumbbell-bench-press',
    name: 'Dumbbell bench press',
    region: 'upper',
    description: '',
    cameraTip: '',
    formCues: [''],
    guideUrl: 'https://musclewiki.com/exercise/dumbbell-bench-press',
  },

  {
    slug: 'dumbbell-glute-bridge',
    name: 'Dumbbell glute bridge',
    region: 'lower',
    description: '',
    cameraTip: '',
    formCues: [''],
    guideUrl: 'https://musclewiki.com/exercise/dumbbell-glute-bridge',
  },

  {
    slug: 'laying-leg-raises',
    name: 'Laying leg raises',
    region: 'upper',
    description: '',
    cameraTip: '',
    formCues: [''],
    guideUrl: 'https://musclewiki.com/exercise/laying-leg-raises',
  },

  
]

export const REGION_LABELS: Record<BodyRegion, string> = {
  upper: 'Upper body',
  lower: 'Lower body',
}

export function getExercise(slug: string) {
  return EXERCISES.find((e) => e.slug === slug)
}

export function exerciseName(slug: string) {
  return getExercise(slug)?.name ?? slug
}
