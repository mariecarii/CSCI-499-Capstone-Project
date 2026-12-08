
from pathlib import Path

import cv2
import joblib
import pandas as pd

import ml_algo_code as ml


# Path to the trained model
MODEL_FILE = (
    Path(__file__).resolve().parent
    / "models"
    / "squat_classifier.joblib"
)


def run(image_path):

    # Check if the image exists
    image_path = Path(image_path)

    if not image_path.exists():
        return "Image file not found."

    # Check if the image can be opened
    image = cv2.imread(str(image_path))

    if image is None:
        return "Invalid image file."

    # Load the trained classifier
    model = joblib.load(MODEL_FILE)

    # Prepare MediaPipe
    ml.ensure_model()
    landmarker = ml.create_landmarker()

    try:
        # Detect body landmarks in the uploaded photo
        points = ml.extract_points(
            landmarker,
            image_path,
            ml.UPDATED_JOINTS
        )

        if points is None:
            return "No person detected in the image."

        # Extract the same features used during training
        features = ml.make_features_updated(points)

        # Arrange features in the correct order
        feature_names = ml.FEATURES + ml.HEAD_FEATS

        input_data = pd.DataFrame(
            [features],
            columns=feature_names
        )

        # Predict the squat category
        prediction = model.predict(input_data)[0]

        # Generate feedback
        if prediction == "Good":
            feedback = "Good squat! Your form looks correct."

        elif prediction == "Bad back":
            feedback = (
                "Your squat may have a back-position issue. "
                "Try maintaining a comfortable, neutral back position."
            )

        elif prediction == "Bad heel":
            feedback = (
                "Your squat may have a heel-position issue. "
                "Try keeping your heels planted."
            )

        else:
            feedback = "Unable to determine squat form."

        return feedback

    finally:
        landmarker.close()
