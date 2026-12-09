"""
Push-up form model: build the training data, train it, and use it on a photo.

Data: "A Multi-View Raw Video Dataset of Seven Fitness Exercises with Good/Bad
Form Labels" (Mendeley Data, DOI 10.17632/kgbb3yn47p.3, CC BY 4.0).
Each video is labeled good or bad form, so this model answers Good / Bad,
and then says which part of the body looks off compared with the good videos.

Train (see README):
    MPLBACKEND=Agg python pushup_ml.py --list     # only show which videos it found
    MPLBACKEND=Agg python pushup_ml.py            # extract frames + train + save
Used by api.py:
    run_pushup(image_path) -> feedback text

It reuses Marie's MediaPipe helpers from ml_algo_code.py, so the pose model and
the way landmarks are read stay the same as the squat model.
"""

import argparse
import re
from pathlib import Path

import cv2
import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.metrics import classification_report, confusion_matrix
from sklearn.model_selection import GroupShuffleSplit
from tqdm import tqdm

import ml_algo_code as ml


# Config / paths

PUSHUP_DIR = ml.DATA_DIR / "Pushup Dataset"   # unzip the Mendeley download in here
PUSHUP_MODEL_FILE = ml.PROJECT_DIR / "models" / "pushup_classifier.joblib"
POINTS_CSV = ml.PROJECT_DIR / "pushup_points.csv"   # cache of extracted landmarks

VIDEO_EXT = {".mp4", ".mov", ".avi", ".mkv", ".m4v"}
VIEWS = ("side", "front", "diagonal")

SAMPLE_FPS = 5           # frames per second taken from each video
BOTTOM_FRACTION = 0.3    # keep the 30% of frames with the most-bent elbows (bottom of the rep)
MAX_BODY_TILT = 50       # degrees; above this the body is closer to standing than to a push-up

PUSHUP_JOINTS = {
    "left_ear": 7, "right_ear": 8,
    "left_shoulder": 11, "right_shoulder": 12,
    "left_elbow": 13, "right_elbow": 14,
    "left_wrist": 15, "right_wrist": 16,
    "left_hip": 23, "right_hip": 24,
    "left_knee": 25, "right_knee": 26,
    "left_ankle": 27, "right_ankle": 28,
}
SIDE_PARTS = ["ear", "shoulder", "elbow", "wrist", "hip", "knee", "ankle"]

PUSHUP_FEATURES = [
    "elbow_angle",   # shoulder-elbow-wrist; small = deep
    "body_line",     # shoulder-hip-ankle; ~180 = straight body
    "hip_offset",    # + = hips sag below the shoulder-ankle line, - = hips piked up
    "knee_angle",    # hip-knee-ankle; ~180 = straight legs
    "head_angle",    # ear-shoulder-hip; smaller = head dropping
    "depth",         # how far the shoulder is above the wrist, in arm lengths; small = deep
    "hand_offset",   # + = hands ahead of the shoulders (toward the head)
    "body_tilt",     # angle of the shoulder-ankle line above horizontal
]

# What to tell the user when a feature is outside the range seen in good push-ups.
# (feature, "high" or "low") -> message
# body_line isn't here on purpose: it can't tell sagging from piking, hip_offset can.
HINTS = {
    ("hip_offset", "high"): "Your hips are sagging. Squeeze your glutes and brace your core "
                            "so your body stays in a straight line.",
    ("hip_offset", "low"): "Your hips are too high. Lower them until your body is a straight "
                           "line from head to heels.",
    ("depth", "high"): "Go lower: bend your elbows until your chest is close to the floor.",
    ("elbow_angle", "high"): "Go lower: bend your elbows until your chest is close to the floor.",
    ("knee_angle", "low"): "Keep your knees straight.",
    ("head_angle", "low"): "Keep your head in line with your body instead of letting it drop.",
    ("hand_offset", "high"): "Move your hands back so they sit under your shoulders.",
    ("hand_offset", "low"): "Move your hands forward so they sit under your shoulders.",
}
GENERIC_BAD = ("Your push-up form may be off. Keep your body in a straight line "
               "and lower your chest close to the floor.")



# Finding the push-up videos

def describe_video(path, root):
    """Read exercise, good/bad, camera view and subject from a video's path.

    The dataset puts these in the folder names and the file name
    (subject_id, exercise, form_quality, view), so we just look for the words.
    Returns None for videos that aren't push-ups or have no good/bad label.
    """
    text = str(path.relative_to(root)).lower()
    if "push" not in text:                     # pushup, push-up, push_up ...
        return None

    has_good, has_bad = "good" in text, "bad" in text
    if has_good == has_bad:                    # neither, or both: can't tell
        return None

    words = set(re.split(r"[^a-z0-9]+", text))
    view = next((v for v in VIEWS if v in words), "unknown")

    # Subject id: file names start with it ("S03_pushup_good_side.mp4" -> "3").
    # If the first part has no number, look for "subject03" / "participant_3" anywhere.
    first = re.split(r"[^A-Za-z0-9]+", path.stem)[0]
    m = re.search(r"0*(\d+)", first) or re.search(
        r"(?:subject|participant|sub)[-_ ]?0*(\d+)", text)
    subject = m.group(1) if m else first

    return {"path": str(path), "video": path.name, "subject": str(subject),
            "quality": "Good" if has_good else "Bad", "view": view}


def find_videos(root=PUSHUP_DIR, views=("side",)):
    """List the push-up videos under root, one row per video.

    The download holds the same videos three times (subject-wise, exercise-wise,
    exercise-quality), so duplicates are dropped by file name + size.
    """
    if not root.exists():
        raise FileNotFoundError(
            f"Push-up dataset not found at: {root}\n"
            "Download it from https://data.mendeley.com/datasets/kgbb3yn47p/3 "
            "and unzip it there (see README).")

    rows, seen = [], set()
    for f in sorted(root.rglob("*")):
        if f.suffix.lower() not in VIDEO_EXT:
            continue
        key = (f.name.lower(), f.stat().st_size)
        if key in seen:
            continue
        info = describe_video(f, root)
        if info is None:
            continue
        seen.add(key)
        rows.append(info)

    videos = pd.DataFrame(rows, columns=["path", "video", "subject", "quality", "view"])
    if views:
        videos = videos[videos["view"].isin(views)]
    return videos.reset_index(drop=True)



# Landmarks and features

def points_from_bgr(landmarker, img_bgr):
    """Same as ml.extract_points, but for an image already in memory (a video frame)."""
    res = ml.detect(landmarker, img_bgr)
    if not res.pose_landmarks:
        return None
    landmarks = res.pose_landmarks[0]
    out = {}
    for name, idx in PUSHUP_JOINTS.items():
        lm = landmarks[idx]
        out[f"{name}_x"] = lm.x
        out[f"{name}_y"] = lm.y
        out[f"{name}_vis"] = lm.visibility
    return out


def pick_side(row):
    """Use whichever side of the body the camera sees better."""
    scores = {s: np.mean([row[f"{s}_{n}_vis"] for n in SIDE_PARTS])
              for s in ("left", "right")}
    return max(scores, key=scores.get)


def make_pushup_features(row):
    s = pick_side(row)
    P = {n: np.array([row[f"{s}_{n}_x"], row[f"{s}_{n}_y"]], dtype=float)
         for n in SIDE_PARTS}

    arm_len = (np.linalg.norm(P["shoulder"] - P["elbow"])
               + np.linalg.norm(P["elbow"] - P["wrist"]) + 1e-9)

    # Shoulder-to-ankle line = where the body should be if it's straight
    line = P["ankle"] - P["shoulder"]
    body_len = np.linalg.norm(line) + 1e-9
    normal = np.array([-line[1], line[0]]) / body_len
    if normal[1] < 0:                      # make it point toward the floor (image y grows downward)
        normal = -normal
    hip_offset = float(np.dot(P["hip"] - P["shoulder"], normal) / body_len)

    facing = 1.0 if P["shoulder"][0] >= P["ankle"][0] else -1.0   # which way the head points
    body_tilt = float(np.degrees(np.arctan2(P["ankle"][1] - P["shoulder"][1],
                                            abs(P["shoulder"][0] - P["ankle"][0]) + 1e-9)))

    return {
        "elbow_angle": ml.angle_3pts(P["shoulder"], P["elbow"], P["wrist"]),
        "body_line":   ml.angle_3pts(P["shoulder"], P["hip"], P["ankle"]),
        "hip_offset":  hip_offset,
        "knee_angle":  ml.angle_3pts(P["hip"], P["knee"], P["ankle"]),
        "head_angle":  ml.angle_3pts(P["ear"], P["shoulder"], P["hip"]),
        "depth":       float((P["wrist"][1] - P["shoulder"][1]) / arm_len),
        "hand_offset": float(facing * (P["wrist"][0] - P["shoulder"][0]) / arm_len),
        "body_tilt":   body_tilt,
    }


def video_bottom_frames(landmarker, video_path, sample_fps=SAMPLE_FPS,
                        bottom_fraction=BOTTOM_FRACTION):
    """Take frames from a video and keep the ones at the bottom of each rep.

    The app checks a photo taken at the bottom of the push-up, so we train on
    the same moment: frames where the elbows are the most bent in that video.
    """
    cap = cv2.VideoCapture(str(video_path))
    fps = cap.get(cv2.CAP_PROP_FPS) or 30
    step = max(1, round(fps / sample_fps))

    rows, i = [], 0
    while True:
        ok, frame = cap.read()
        if not ok:
            break
        if i % step == 0:
            pts = points_from_bgr(landmarker, frame)
            if pts is not None:
                feats = make_pushup_features(pts)
                if feats["body_tilt"] <= MAX_BODY_TILT:   # skip standing / setting up
                    rows.append({"frame": i, **pts, **feats})
        i += 1
    cap.release()

    if not rows:
        return []
    cutoff = np.quantile([r["elbow_angle"] for r in rows], bottom_fraction)
    return [r for r in rows if r["elbow_angle"] <= cutoff]


def extract_dataset(videos, sample_fps=SAMPLE_FPS):
    """Run pose detection on every video and save the bottom-of-rep frames to a CSV."""
    ml.ensure_model()
    landmarker = ml.create_landmarker()
    rows = []
    try:
        for _, v in tqdm(videos.iterrows(), total=len(videos), desc="videos"):
            for r in video_bottom_frames(landmarker, v["path"], sample_fps):
                rows.append({"video": v["video"], "subject": v["subject"],
                             "quality": v["quality"], "view": v["view"], **r})
    finally:
        landmarker.close()

    points = pd.DataFrame(rows)
    points.to_csv(POINTS_CSV, index=False)
    print(f"Saved {len(points)} frames from {len(videos)} videos to {POINTS_CSV.name}")
    return points



# Training

def train_pushup_model(points):
    data = points.dropna(subset=PUSHUP_FEATURES).copy()
    data["subject"] = data["subject"].astype(str)
    print("\nFrames per class:\n", data["quality"].value_counts().to_string())
    print("Subjects:", data["subject"].nunique(), "| Videos:", data["video"].nunique())

    # Test on people the model has never seen. Frames from the same video look
    # almost the same, so a random split would give a fake high score.
    split = GroupShuffleSplit(n_splits=1, test_size=0.25, random_state=42)
    tr_idx, te_idx = next(split.split(data, data["quality"], groups=data["subject"]))
    train, test = data.iloc[tr_idx], data.iloc[te_idx]

    rf = RandomForestClassifier(n_estimators=300, class_weight="balanced", random_state=42)
    rf.fit(train[PUSHUP_FEATURES], train["quality"])
    pred = rf.predict(test[PUSHUP_FEATURES])

    print(f"\n=== Push-up Random Forest, tested on {test['subject'].nunique()} unseen people ===")
    print("Per frame:")
    print(classification_report(test["quality"], pred, zero_division=0))
    print(pd.DataFrame(confusion_matrix(test["quality"], pred, labels=["Good", "Bad"]),
                       index=["true Good", "true Bad"], columns=["pred Good", "pred Bad"]))

    # Per video: majority vote over its frames
    votes = test.assign(pred=pred).groupby("video").agg(
        quality=("quality", "first"), pred=("pred", lambda p: p.mode()[0]))
    print(f"\nPer video (majority vote): {(votes['quality'] == votes['pred']).mean():.1%} "
          f"of {len(votes)} videos correct")

    print("\nFeature importance:")
    print(pd.Series(rf.feature_importances_, index=PUSHUP_FEATURES)
          .sort_values(ascending=False).round(3).to_string())

    # The score above is the honest one. Now train on everyone for the saved model.
    final = RandomForestClassifier(n_estimators=300, class_weight="balanced", random_state=42)
    final.fit(data[PUSHUP_FEATURES], data["quality"])

    # Normal range of each feature in GOOD push-ups, used to explain a "Bad" result
    good = data[data["quality"] == "Good"][PUSHUP_FEATURES]
    good_ranges = {f: (float(good[f].quantile(0.10)), float(good[f].quantile(0.90)))
                   for f in PUSHUP_FEATURES}

    PUSHUP_MODEL_FILE.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump({"model": final, "features": PUSHUP_FEATURES, "good_ranges": good_ranges},
                PUSHUP_MODEL_FILE)
    print("\nTrained model saved to:", PUSHUP_MODEL_FILE)
    return final



# Using the model on an uploaded photo

def explain_bad(feats, good_ranges):
    """Find the feature furthest outside the good range and turn it into advice."""
    best, best_dist = None, 0.0
    for (feat, direction), _ in HINTS.items():
        lo, hi = good_ranges[feat]
        width = (hi - lo) or 1e-9
        value = feats[feat]
        dist = (value - hi) / width if direction == "high" else (lo - value) / width
        if dist > best_dist:
            best, best_dist = (feat, direction), dist
    return HINTS[best] if best else GENERIC_BAD


def run_pushup(image_path):
    image_path = Path(image_path)
    if not image_path.exists():
        return "Image file not found."
    image = cv2.imread(str(image_path))
    if image is None:
        return "Invalid image file."

    bundle = joblib.load(PUSHUP_MODEL_FILE)   # FileNotFoundError if the model isn't downloaded

    ml.ensure_model()
    landmarker = ml.create_landmarker()
    try:
        points = points_from_bgr(landmarker, image)
    finally:
        landmarker.close()

    if points is None:
        return "No person detected in the image."

    feats = make_pushup_features(points)
    if feats["body_tilt"] > MAX_BODY_TILT:
        return ("This doesn't look like a push-up. Upload a side-view photo taken "
                "at the bottom of your push-up, with your whole body in frame.")

    X = pd.DataFrame([feats], columns=bundle["features"])
    prediction = bundle["model"].predict(X)[0]

    if prediction == "Good":
        return "Good push-up! Your form looks correct."
    return explain_bad(feats, bundle["good_ranges"])



# Main

def main():
    parser = argparse.ArgumentParser(description="Train the push-up form model")
    parser.add_argument("--views", nargs="+", default=["side"], choices=VIEWS,
                        help="camera angles to train on (default: side)")
    parser.add_argument("--fps", type=float, default=SAMPLE_FPS,
                        help="frames per second to sample from each video")
    parser.add_argument("--list", action="store_true",
                        help="only list the videos that were found, then stop")
    parser.add_argument("--redo", action="store_true",
                        help="re-extract frames even if pushup_points.csv exists")
    args = parser.parse_args()

    videos = find_videos(PUSHUP_DIR, tuple(args.views))
    print(f"Found {len(videos)} push-up videos ({', '.join(args.views)} view)")
    if videos.empty:
        print("Nothing to train on. Check the folder and the --views option.")
        return
    print(videos.groupby(["quality", "view"]).size().to_string())
    print("Subjects:", videos["subject"].nunique(),
          "| example:", videos.iloc[0]["video"], "-> subject", videos.iloc[0]["subject"])
    if args.list:
        return

    if POINTS_CSV.exists() and not args.redo:
        print(f"Using cached {POINTS_CSV.name} (pass --redo to extract again)")
        points = pd.read_csv(POINTS_CSV)
        points = points[points["view"].isin(args.views)]
    else:
        points = extract_dataset(videos, args.fps)

    if points.empty:
        print("No usable frames: MediaPipe didn't find a person in push-up position.")
        return
    train_pushup_model(points)


if __name__ == "__main__":
    main()
