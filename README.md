# CSCI-499-Capstone-Project
AI Form Checker

# Built With
[![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![MediaPipe](https://img.shields.io/badge/MediaPipe-0097A7?style=for-the-badge&logo=google&logoColor=white)](https://ai.google.dev/edge/mediapipe/solutions/guide)
[![NumPy](https://img.shields.io/badge/NumPy-013243?style=for-the-badge&logo=numpy&logoColor=white)](https://numpy.org/)
[![Scikit-learn](https://img.shields.io/badge/Scikit--learn-F7931E?style=for-the-badge&logo=scikitlearn&logoColor=white)](https://scikit-learn.org/)
[![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)](https://fastapi.tiangolo.com/)
[![Next.js](https://img.shields.io/badge/Next.js-000000?style=for-the-badge&logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?style=for-the-badge&logo=supabase&logoColor=white)](https://supabase.com/)

# Our Goal

Help people check their exercise form from their device's camera. We extract body pose landmarks with MediaPipe, then train a classifier on those joint positions to tell good form from bad. The web app lets users pick an exercise, check a photo of their squat, run a camera session, and keep a history of their workouts.

# How It Fits Together

```
Browser ──► Next.js web app (formcheck-web/, port 3000) ──► Supabase (accounts, workouts, emails)
                    │
                    └── squat / push-up photo ──► Python model server (api.py, port 8000)
                                          MediaPipe → features → trained classifier
                                          ◄── feedback text, e.g. "Good squat! Your form looks correct."
```

The web app and the model server are two separate programs. Run both to use the photo check.

# Project Structure

| Path | What it is |
| --- | --- |
| [formcheck-web/](formcheck-web/) | Next.js web app: sign-in, exercise guides, photo check, camera sessions, workout history, settings |
| [api.py](api.py) | FastAPI model server: `POST /upload` takes a photo plus the exercise (`squats` or `push-up`) and returns feedback text |
| [run_on_upload.py](run_on_upload.py) | Runs one squat photo through MediaPipe and the trained classifier |
| [pushup_ml.py](pushup_ml.py) | Push-up model: builds training data from the videos, trains it, and checks one photo |
| [ml_algo_code.py](ml_algo_code.py) | Training script: extracts landmarks from the dataset, builds features, trains and saves the model |
| [ml_algo_.ipynb](ml_algo_.ipynb) | Notebook version of the ML work (exploration and charts) |
| `models/` | `squat_classifier.joblib` and `pushup_classifier.joblib` (trained models) and `pose_landmarker_heavy.task` (MediaPipe, downloads itself) |
| [requirements.txt](requirements.txt) | Python packages for the model server and training |
| [supabase/](supabase/) | Database migration (the `workouts` table with row-level security) and auth email templates |
| [.env.local.example](.env.local.example) | Template for the web app's environment variables |

# Getting Started

These steps were written on **Windows with WSL (Ubuntu)**. They also work on macOS and Linux; skip the WSL notes there.

## What you need

- **Node.js 20 or newer** (`node --version`)
- **Python 3** with `venv` (`python3 --version`)
- A **[Supabase](https://supabase.com/)** project
- The trained model files **`models/squat_classifier.joblib`** and **`models/pushup_classifier.joblib`** (see [step 3](#3-ml-model-server))

> **On WSL:** run every command inside the WSL (Ubuntu) terminal, not PowerShell, and keep the project in your Linux home folder (for example `~/vsc/CSCI-499-Capstone-Project`).

## 1. Supabase

1. Create a Supabase project.
2. In the dashboard's **SQL Editor**, run [supabase/migrations/20261008000000_workouts.sql](supabase/migrations/20261008000000_workouts.sql).
3. Under **Authentication**:
   - **URL Configuration:** set **Site URL** to `http://localhost:3000` and add `http://localhost:3000/**` to **Redirect URLs**.
   - **Sign In / Providers → Email:** turn on **Confirm email** (or turn it off while developing to skip confirmation emails).
   - **Emails → Templates:** paste [confirm-signup.html](supabase/email-templates/confirm-signup.html) into **Confirm signup** and [reset-password.html](supabase/email-templates/reset-password.html) into **Reset Password**.
   - **Emails → SMTP Settings** (optional but recommended): Supabase's built-in sender only allows a few emails per hour. We use a dedicated Gmail account with an App Password (`smtp.gmail.com`, port `587`).

## 2. Environment variables

Copy the template into the web app folder and fill it in:

```bash
cp .env.local.example formcheck-web/.env.local
```

| Variable | Where to find it |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase dashboard → **Connect** |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase dashboard → **Connect** |
| `FASTAPI_URL` | `http://localhost:8000` (the model server from step 3). Leave it empty to run the photo check in **test mode**, which always answers "Good squat" / "Good push-up". |

Never commit `.env.local`; it is ignored by Git. After changing it, restart the dev server.

## 3. ML model server

Ubuntu does not let `pip` install packages system-wide (you would see `error: externally-managed-environment`), so the project uses a **virtual environment** (`.venv`), a private Python folder for this project.

**setup** (from the repo root):

```bash
sudo apt update && sudo apt install -y python3-venv python3-full
python3 -m venv .venv
source .venv/bin/activate      
pip install -r requirements.txt
```

**Get the trained models:** the model files are too big for GitHub, so they are shared separately. Download `squat_classifier.joblib` and `pushup_classifier.joblib` from the team's Google Drive folder (ask a teammate for access) and put them in `models/` at the repo root (create the folder). You can also train them yourself (see [Training the models](#training-the-models)). If one is missing, only that exercise's photo check fails.

The MediaPipe pose model (`models/pose_landmarker_heavy.task`, about 30 MB) downloads automatically on the first photo, so the first check needs internet and takes longer.

**Start the server** (every time, in its own terminal):

```bash
cd ~/vsc/CSCI-499-Capstone-Project
source .venv/bin/activate
uvicorn api:app --port 8000
```

Leave this terminal open. Each photo can take a few seconds.

## 4. Web app

In a **second terminal**:

```bash
cd ~/vsc/CSCI-499-Capstone-Project/formcheck-web
npm ci          # installs the exact versions from package-lock.json
npm run dev
```

Use `npm ci` (not `npm install`) for setup: it installs exactly what is in `package-lock.json` and does not rewrite it, so you don't end up with an accidental lockfile change in `git status`.

Open **[http://localhost:3000](http://localhost:3000)**, sign up, then go to **Exercises → Squats** (or **Push up**) **→ Start → Check a photo**. Upload a side-view photo taken at the bottom of the squat or push-up, with your whole body in frame.

> **On WSL:** use `http://localhost:3000`, **not** `http://127.0.0.1:3000`; WSL only forwards `localhost` to Windows. If the browser still can't connect, run `npm run dev:wsl` instead of `npm run dev`.

# Training the models

The datasets are not in the repo (they are too large and are ignored by Git). Run everything below from the repo root with the virtual environment active.

## Squat model

The dataset is not in the repo (it is too large and is ignored by Git). We use the **Squat Dataset** by Christopher Teng (Binus University): side-view squat photos labeled Good, Bad Back and Bad Heel. Download `Dataset.zip` (about 824 MB) from [Zenodo](https://zenodo.org/records/17558630). License: CC BY 4.0, cite as *Teng, Christopher. "Squat Dataset." Zenodo, 2025. DOI: 10.5281/zenodo.17558630*.

1. Unzip it so the folders end up exactly here:

   ```
   Datasets/Squat Dataset/Dataset/train/{Bad back, Bad heel, Good}/
   Datasets/Squat Dataset/Dataset/test/{Bad back, Bad heel, Good}/
   ```

   ```bash
   mkdir -p "Datasets/Squat Dataset"
   unzip ~/Downloads/Dataset.zip -d "Datasets/Squat Dataset"   # on WSL: /mnt/c/Users/<you>/Downloads/Dataset.zip
   ls "Datasets/Squat Dataset/Dataset/train" "Datasets/Squat Dataset/Dataset/test"
   ```

2. Both `train/` and `test/` must list **`Bad back  Bad heel  Good`** (lowercase b and h).

   ```bash
   cd "Datasets/Squat Dataset/Dataset"
   for split in train test; do
     [ -d "$split/Bad Back" ] && mv "$split/Bad Back" "$split/Bad back"
     [ -d "$split/Bad Heel" ] && mv "$split/Bad Heel" "$split/Bad heel"
   done
   cd -
   ```

3. With the virtual environment active, from the repo root:

   ```bash
   MPLBACKEND=Agg python ml_algo_code.py
   ```

## Push-up model

We use **A Multi-View Raw Video Dataset of Seven Fitness Exercises with Good/Bad Form Labels** (Mendeley Data): smartphone videos of 26 people from the front, side and diagonal, each labeled good or bad form. License: CC BY 4.0, cite as *Mashetty, Abhishek et al. "A Multi-View Raw Video Dataset of Seven Fitness Exercises with Good/Bad Form Labels." Mendeley Data, V3, 2026. DOI: 10.17632/kgbb3yn47p.3*.

1. Open the [dataset page](https://data.mendeley.com/datasets/kgbb3yn47p/3), click **Download All**, and unzip it into `Datasets/Pushup Dataset/`. Any folder layout works: the script searches every subfolder for videos with "push" in the path and "good" or "bad" in the folder or file name.

   ```bash
   mkdir -p "Datasets/Pushup Dataset"
   unzip ~/Downloads/<downloaded file>.zip -d "Datasets/Pushup Dataset"   # on WSL: /mnt/c/Users/<you>/Downloads/...
   # if the download has more .zip files inside, unzip those where they are:
   find "Datasets/Pushup Dataset" -name "*.zip" -execdir unzip -o -q {} \;
   ```

2. Check what it found (nothing is processed yet):

   ```bash
   MPLBACKEND=Agg python pushup_ml.py --list
   ```

   It should list side-view **Good** and **Bad** videos and about 26 subjects. Check that the example file's subject number looks right.

3. Train:

   ```bash
   MPLBACKEND=Agg python pushup_ml.py
   ```

   - It runs MediaPipe on 5 frames per second of every side-view video and keeps the frames from the **bottom of each rep**, which is the moment the app asks users to photograph. This is the slow part, so the result is cached in `pushup_points.csv`. Add `--redo` to extract again.
   - It tests on **people the model never saw** (split by subject), because frames from the same video look almost identical and a random split would give a falsely high score. It prints the per-frame and per-video results, then retrains on everyone and saves `models/pushup_classifier.joblib`.
   - The dataset only says good or bad. When a photo is "Bad", the app says *what* looks off (hips sagging, hips too high, not low enough, bent knees, head dropping, hand position) by comparing the photo with the range seen in the good push-ups.
   - Options: `--views side diagonal` to also train on diagonal videos, `--fps 3` to extract faster.

4. Upload `models/pushup_classifier.joblib` to the team's Google Drive folder so everyone uses the same model.

# Troubleshooting

| Problem | Fix |
| --- | --- |
| `uvicorn: command not found` | The virtual environment isn't active: `source .venv/bin/activate` |
| Photo check says **"(test mode)"** | `FASTAPI_URL` is missing from `formcheck-web/.env.local`, or the dev server wasn't restarted after adding it |
| **"No person detected in the image"** | Use a side-view photo with your whole body (head to feet) in frame |
| **"Model server error (500)"** | The server terminal shows the cause. `FileNotFoundError ... squat_classifier.joblib` or `pushup_classifier.joblib` means that model file isn't in `models/` (see [step 3](#3-ml-model-server)) |
| `pushup_ml.py` says **"Found 0 push-up videos"** | The videos aren't under `Datasets/Pushup Dataset/` yet, or are still inside a .zip (see [Push-up model](#push-up-model)) |
| `Your project's URL and Key are required to create a Supabase client!` | Check `formcheck-web/.env.local`, then restart with `rm -rf .next && npm run dev` |
| Browser shows **"Unable to connect"** on WSL | Use `http://localhost:3000`, or run `npm run dev:wsl` |

MIT. See [LICENSE](LICENSE).
