from pathlib import Path
from urllib.request import urlretrieve

import cv2
import matplotlib.pyplot as plt
import mediapipe as mp
import numpy as np
import pandas as pd
from mediapipe.tasks import python as mp_python
from mediapipe.tasks.python import vision
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    ConfusionMatrixDisplay,
    classification_report,
)
from sklearn.pipeline import make_pipeline
from sklearn.preprocessing import StandardScaler
from tqdm import tqdm


# Config / paths

# Paths are relative to this file, so it works no matter where VS Code's
# terminal is opened from.
PROJECT_DIR = Path(__file__).resolve().parent
DATA_DIR = PROJECT_DIR / "Datasets"
SQUATS_DIR = DATA_DIR / "Squat Dataset" / "Dataset"
REHAB_DIR = DATA_DIR / "Rehab24-6"

IMG_EXT = {".jpg", ".jpeg", ".png", ".bmp", ".webp"}

MODEL_PATH = PROJECT_DIR / "models" / "pose_landmarker_heavy.task"
MODEL_URL = (
    "https://storage.googleapis.com/mediapipe-models/"
    "pose_landmarker/pose_landmarker_heavy/float16/1/"
    "pose_landmarker_heavy.task"
)

# MediaPipe landmark indices used for the first feature set
JOINTS = {
    "left_shoulder": 11, "right_shoulder": 12,
    "left_hip": 23, "right_hip": 24,
    "left_knee": 25, "right_knee": 26,
    "left_ankle": 27, "right_ankle": 28,
    "left_heel": 29, "right_heel": 30,
    "left_foot_index": 31, "right_foot_index": 32,
}

# Extended set (adds nose, ears, wrists) to help detect "Bad back"
UPDATED_JOINTS = {
    "nose": 0,
    "left_ear": 7, "right_ear": 8,
    "left_shoulder": 11, "right_shoulder": 12,
    "left_wrist": 15, "right_wrist": 16,
    "left_hip": 23, "right_hip": 24,
    "left_knee": 25, "right_knee": 26,
    "left_ankle": 27, "right_ankle": 28,
    "left_heel": 29, "right_heel": 30,
    "left_foot_index": 31, "right_foot_index": 32,
}

BODY_PARTS = ["shoulder", "hip", "knee", "ankle", "heel", "foot_index"]
FEATURES = ["knee_angle", "hip_angle", "ankle_angle",
            "torso_lean", "heel_lift", "knee_over_toe"]
HEAD_FEATS = ["head_angle", "ear_over_shoulder", "nose_over_hip",
              "ear_drop", "torso_len_ratio"]



# Dataset helpers

def check_paths():
    """Verify the dataset folders can be reached."""
    print("Project dir:", PROJECT_DIR)
    print("Datasets folder exists:", DATA_DIR.exists())
    print("Squat folder exists:", SQUATS_DIR.exists())
    print("Rehab dataset exists:", REHAB_DIR.exists())

    if not SQUATS_DIR.exists():
        raise FileNotFoundError(f"Squat dataset not found at: {SQUATS_DIR}")

    for split in ["train", "test"]:
        split_dir = SQUATS_DIR / split
        print(f"\n{split}: exists = {split_dir.exists()}")
        for cls_dir in sorted(p for p in split_dir.iterdir() if p.is_dir()):
            n = sum(1 for f in cls_dir.iterdir() if f.suffix.lower() in IMG_EXT)
            print(f"  {cls_dir.name:<12} {n} images")


def list_images(folder):
    """Return a sorted list of the image files in the given folder."""
    return sorted(f for f in folder.iterdir() if f.suffix.lower() in IMG_EXT)


def get_classes():
    """Class names = subfolders of the train folder."""
    return sorted(p.name for p in (SQUATS_DIR / "train").iterdir() if p.is_dir())


def show_sample_grid(classes):
    """Show up to 4 example images per class."""
    fig, axes = plt.subplots(len(classes), 4, figsize=(12, 3 * len(classes)))
    for r, cls in enumerate(classes):
        for c, f in enumerate(list_images(SQUATS_DIR / "train" / cls)[:4]):
            img = cv2.cvtColor(cv2.imread(str(f)), cv2.COLOR_BGR2RGB)
            axes[r, c].imshow(img)
            axes[r, c].axis("off")
            if c == 0:
                axes[r, c].set_title(cls, loc="left")
    plt.tight_layout()
    plt.show()



# MediaPipe pose detection

def ensure_model():
    """Download the pose landmarker model if it isn't already on disk."""
    MODEL_PATH.parent.mkdir(parents=True, exist_ok=True)
    if not MODEL_PATH.exists():
        print("Downloading pose model...")
        urlretrieve(MODEL_URL, str(MODEL_PATH))
    print("Model ready:", MODEL_PATH.exists())


def create_landmarker():
    options = vision.PoseLandmarkerOptions(
        base_options=mp_python.BaseOptions(model_asset_path=str(MODEL_PATH)),
        running_mode=vision.RunningMode.IMAGE,  # each image processed independently
        num_poses=1,                            # one person per image
    )
    return vision.PoseLandmarker.create_from_options(options)


def detect(landmarker, img_bgr):
    # OpenCV loads BGR, MediaPipe expects RGB
    rgb = np.ascontiguousarray(cv2.cvtColor(img_bgr, cv2.COLOR_BGR2RGB))
    mp_image = mp.Image(image_format=mp.ImageFormat.SRGB, data=rgb)
    return landmarker.detect(mp_image)


def extract_points(landmarker, img_path, joints):
    """Return {joint_x, joint_y, joint_vis} for each joint, or None on failure."""
    img = cv2.imread(str(img_path))
    if img is None:
        return None
    res = detect(landmarker, img)
    if not res.pose_landmarks:
        return None

    landmarks = res.pose_landmarks[0]
    out = {}
    for name, idx in joints.items():
        lm = landmarks[idx]
        out[f"{name}_x"] = lm.x
        out[f"{name}_y"] = lm.y
        out[f"{name}_vis"] = lm.visibility
    return out


def extract_split_points(landmarker, split, classes, joints):
    """Run pose detection on every image in SQUATS_DIR/<split>/<class>/."""
    rows = []
    for cls in classes:
        folder = SQUATS_DIR / split / cls
        assert folder.exists(), f"Missing folder: {folder}"  # catches class-name mismatches
        for f in tqdm(list_images(folder), desc=f"{split}/{cls}"):
            pts = extract_points(landmarker, f, joints)
            row = {"split": split, "class": cls, "file": f.name,
                   "detected": pts is not None}
            if pts:
                row.update(pts)
            rows.append(row)
    return pd.DataFrame(rows)



# Feature engineering

def angle_3pts(a, b, c):
    """Angle at point b formed by a-b-c, in degrees."""
    a, b, c = np.array(a), np.array(b), np.array(c)
    v1, v2 = a - b, c - b
    cos = np.dot(v1, v2) / (np.linalg.norm(v1) * np.linalg.norm(v2) + 1e-9)
    return float(np.degrees(np.arccos(np.clip(cos, -1, 1))))


def pick_side(row):
    """Choose the better-tracked side (left or right) by mean visibility."""
    scores = {
        s: np.mean([row[f"{s}_{n}_vis"] for n in BODY_PARTS])
        for s in ("left", "right")
    }
    return max(scores, key=scores.get)


def make_features(row):
    s = pick_side(row)
    P = {n: np.array([row[f"{s}_{n}_x"], row[f"{s}_{n}_y"]]) for n in BODY_PARTS}

    shank = np.linalg.norm(P["knee"] - P["ankle"]) + 1e-9   # lower-leg length (normalizer)
    torso = P["shoulder"] - P["hip"]
    up = np.array([0, -1])                                   # image y points down
    facing = 1.0 if P["foot_index"][0] >= P["heel"][0] else -1.0  # direction person faces

    torso_lean = np.degrees(np.arccos(np.clip(
        np.dot(torso, up) / (np.linalg.norm(torso) + 1e-9), -1, 1)))

    return {
        "knee_angle":    angle_3pts(P["hip"], P["knee"], P["ankle"]),
        "hip_angle":     angle_3pts(P["shoulder"], P["hip"], P["knee"]),
        "ankle_angle":   angle_3pts(P["knee"], P["ankle"], P["foot_index"]),
        "torso_lean":    torso_lean,
        "heel_lift":     (P["foot_index"][1] - P["heel"][1]) / shank,
        "knee_over_toe": facing * (P["knee"][0] - P["foot_index"][0]) / shank,
    }


def make_features_updated(row):
    base = make_features(row)  # the original 6 features
    s = pick_side(row)
    P = {n: np.array([row[f"{s}_{n}_x"], row[f"{s}_{n}_y"]]) for n in BODY_PARTS}
    ear = np.array([row[f"{s}_ear_x"], row[f"{s}_ear_y"]])
    nose = np.array([row["nose_x"], row["nose_y"]])

    shank = np.linalg.norm(P["knee"] - P["ankle"]) + 1e-9
    torso_len = np.linalg.norm(P["shoulder"] - P["hip"]) + 1e-9
    facing = 1.0 if P["foot_index"][0] >= P["heel"][0] else -1.0

    base.update({
        # ~180 = head, shoulder, hip in a line; smaller = head drooping / back rounding
        "head_angle":        angle_3pts(ear, P["shoulder"], P["hip"]),
        # how far the ear sits ahead of (+) or behind (-) the shoulder, in shin lengths
        "ear_over_shoulder": facing * (ear[0] - P["shoulder"][0]) / shank,
        # how far the nose sits ahead of the hip
        "nose_over_hip":     facing * (nose[0] - P["hip"][0]) / shank,
        # how far the ear has dropped below the shoulder, relative to torso length
        "ear_drop":          (ear[1] - P["shoulder"][1]) / torso_len,
        # shoulder-hip distance relative to leg length; a collapsing back can shorten it
        "torso_len_ratio":   torso_len / shank,
    })
    return base


def build_feature_table(points_df, feature_fn):
    """Drop undetected images, compute features, add GOOD/BAD label."""
    valid = points_df[points_df["detected"]].copy()
    feats = pd.DataFrame([feature_fn(r) for _, r in valid.iterrows()],
                         index=valid.index)
    data = pd.concat([valid[["split", "class", "file"]], feats], axis=1)
    data["label"] = np.where(data["class"].str.lower().str.contains("good"),
                             "GOOD", "BAD")
    return data



# Visualisation

def plot_feature_boxplots(data):
    print(data.groupby("class")[FEATURES].mean().round(2))
    fig, axes = plt.subplots(2, 3, figsize=(15, 8))
    for ax, feat in zip(axes.ravel(), FEATURES):
        data.boxplot(column=feat, by="class", ax=ax)
        ax.set_title(feat)
        ax.set_xlabel("")
    plt.suptitle("")
    plt.tight_layout()
    plt.show()



# Modelling

def train_and_evaluate(train, test):
    """Baseline LogReg + Random Forest (GOOD/BAD) + Random Forest (3-class)."""
    # Baseline: Logistic Regression
    baseline = make_pipeline(
        StandardScaler(),
        LogisticRegression(class_weight="balanced", max_iter=1000),
    )
    baseline.fit(train[FEATURES], train["label"])
    print("\n=== BASELINE: Logistic Regression (GOOD vs BAD) ===")
    print(classification_report(test["label"], baseline.predict(test[FEATURES])))

    # Main model: Random Forest (GOOD vs BAD)
    rf = RandomForestClassifier(n_estimators=300, class_weight="balanced",
                                random_state=42)
    rf.fit(train[FEATURES], train["label"])
    pred = rf.predict(test[FEATURES])
    print("=== MAIN: Random Forest (GOOD vs BAD) ===")
    print(classification_report(test["label"], pred))
    ConfusionMatrixDisplay.from_predictions(test["label"], pred,
                                            labels=["GOOD", "BAD"])
    plt.title("Random Forest: GOOD vs BAD")
    plt.show()

    pd.Series(rf.feature_importances_, index=FEATURES).sort_values().plot.barh(
        title="Feature importance (GOOD vs BAD)")
    plt.show()

    # 3-class version: can it tell WHY a squat is bad?
    rf3 = RandomForestClassifier(n_estimators=300, class_weight="balanced",
                                 random_state=42)
    rf3.fit(train[FEATURES], train["class"])
    pred3 = rf3.predict(test[FEATURES])
    print("=== Random Forest (3-class) ===")
    print(classification_report(test["class"], pred3))
    ConfusionMatrixDisplay.from_predictions(test["class"], pred3,
                                            xticks_rotation=45)
    plt.title("Random Forest: 3-class")
    plt.show()

    return pred3


def analyze_bad_back_misses(test, pred3):
    """Look at Bad-back images that the 3-class model labelled as Good."""
    test_eval = test.copy()
    test_eval["pred3"] = pred3
    missed = test_eval[(test_eval["class"] == "Bad back") &
                       (test_eval["pred3"] == "Good")]
    print(len(missed), "bad-back images predicted as Good")
    if len(missed) == 0:
        return

    n = min(8, len(missed))
    fig, axes = plt.subplots(2, 4, figsize=(16, 8))
    for ax in axes.ravel():
        ax.axis("off")
    for ax, (_, r) in zip(axes.ravel(), missed.sample(n, random_state=0).iterrows()):
        img = cv2.cvtColor(
            cv2.imread(str(SQUATS_DIR / "test" / r["class"] / r["file"])),
            cv2.COLOR_BGR2RGB)
        ax.imshow(img)
        ax.set_title(r["file"], fontsize=8)
    plt.show()

    # Do they look like Good squats on the numbers?
    print(missed[FEATURES].mean().round(2))
    print(test_eval[test_eval["class"] == "Good"][FEATURES].mean().round(2))


def evaluate_feature_sets(train3, test3):
    """Compare LogReg and RandomForest with and without head/neck features."""
    def evaluate(feats, name):
        models = {
            "LogReg": make_pipeline(
                StandardScaler(),
                LogisticRegression(class_weight="balanced", max_iter=2000)),
            "RandForest": RandomForestClassifier(
                n_estimators=300, class_weight="balanced", random_state=42),
        }
        rows = {}
        for mname, model in models.items():
            model.fit(train3[feats], train3["class"])
            rep = classification_report(test3["class"],
                                        model.predict(test3[feats]),
                                        output_dict=True, zero_division=0)
            rows[f"{name} | {mname}"] = {
                "accuracy": rep["accuracy"],
                "BadBack recall": rep["Bad back"]["recall"],
                "BadBack precision": rep["Bad back"]["precision"],
                "BadHeel recall": rep["Bad heel"]["recall"],
                "Good precision": rep["Good"]["precision"],
            }
        return pd.DataFrame(rows).T

    results = [evaluate(FEATURES, "original 6"),
               evaluate(FEATURES + HEAD_FEATS, "+ head/neck")]
    print(pd.concat(results).round(3))


import joblib

MODEL_FILE = PROJECT_DIR / "models" / "squat_classifier.joblib"


def final_head_neck_model(train3, test3):
    all_feats = FEATURES + HEAD_FEATS

    rf_head = RandomForestClassifier(
        n_estimators=300,
        class_weight="balanced",
        random_state=42
    )

    # Train the model
    rf_head.fit(train3[all_feats], train3["class"])

    # Evaluate the model
    test3 = test3.assign(pred=rf_head.predict(test3[all_feats]))

    print(classification_report(test3["class"], test3["pred"]))

    n_missed = (
        (test3["class"] == "Bad back") &
        (test3["pred"] == "Good")
    ).sum()

    print("Bad back predicted as Good:", n_missed)

    # Save the trained model
    MODEL_FILE.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(rf_head, MODEL_FILE)

    print("Trained model saved to:", MODEL_FILE)

    return rf_head


# Main

def main():
    check_paths()
    classes = get_classes()
    print("\nClasses:", classes)
    show_sample_grid(classes)

    ensure_model()
    landmarker = create_landmarker()

    try:
        # ---- Step 1: extract landmarks (original joints) ----
        train_points = extract_split_points(landmarker, "train", classes, JOINTS)
        train_points.to_csv(PROJECT_DIR / "train_points.csv", index=False)
        print(train_points.groupby("class")["detected"].agg(["sum", "count", "mean"]))

        test_points = extract_split_points(landmarker, "test", classes, JOINTS)

        points_df = pd.concat([train_points, test_points], ignore_index=True)
        points_df.to_csv(PROJECT_DIR / "squat_points_all.csv", index=False)
        print(points_df.groupby(["split", "class"])["detected"]
              .agg(["sum", "count", "mean"]))

        # ---- Step 2: build features ----
        data = build_feature_table(points_df, make_features)
        data.to_csv(PROJECT_DIR / "squat_features.csv", index=False)
        train = data[data["split"] == "train"]
        test = data[data["split"] == "test"]
        print(f"\n{len(train)} train rows, {len(test)} test rows")
        print(train["label"].value_counts())

        plot_feature_boxplots(data)

        # ---- Step 3: train + evaluate ----
        pred3 = train_and_evaluate(train, test)
        analyze_bad_back_misses(test, pred3)

        # ---- Step 4: re-run with head/neck landmarks ----
        points_v3 = pd.concat(
            [extract_split_points(landmarker, "train", classes, UPDATED_JOINTS),
             extract_split_points(landmarker, "test", classes, UPDATED_JOINTS)],
            ignore_index=True)
        points_v3.to_csv(PROJECT_DIR / "squat_points_v3.csv", index=False)
        print(points_v3.groupby(["split", "class"])["detected"]
              .agg(["sum", "count", "mean"]))

        data3 = build_feature_table(points_v3, make_features_updated)
        data3 = data3.dropna(subset=FEATURES + HEAD_FEATS)
        data3.to_csv(PROJECT_DIR / "squat_features_v3.csv", index=False)
        train3 = data3[data3["split"] == "train"]
        test3 = data3[data3["split"] == "test"]

        # Does head/neck data separate Bad back from Good?
        print(data3[data3["class"].isin(["Bad back", "Good"])]
              .groupby("class")[HEAD_FEATS].mean().T.round(2))

        evaluate_feature_sets(train3, test3)
        final_head_neck_model(train3, test3)

    finally:
        # Holds memory while open, so always close when finished
        landmarker.close()


if __name__ == "__main__":
    main()
