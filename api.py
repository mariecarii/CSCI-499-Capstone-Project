

from fastapi import FastAPI, UploadFile, File, Form, HTTPException
from fastapi.responses import PlainTextResponse
import tempfile

from run_on_upload import run
from pushup_ml import run_pushup

app = FastAPI()

# Which function checks which exercise. The web app sends the exercise's slug.
CHECKERS = {
    "squats": run,
    "push-up": run_pushup,
}


@app.post("/upload", response_class=PlainTextResponse)
async def upload_photo(file: UploadFile = File(...), exercise: str = Form("squats")):

    # Older callers don't send "exercise", so it defaults to squats
    checker = CHECKERS.get(exercise)
    if checker is None:
        raise HTTPException(status_code=400, detail=f"No model for exercise: {exercise}")

    # Read the uploaded photo
    image_data = await file.read()

    # Create a temporary file for the photo
    with tempfile.NamedTemporaryFile(suffix=".jpg") as temp_file:

        # Write the photo to the temporary file
        temp_file.write(image_data)
        temp_file.flush()

        # Pass the photo to the right model's run function
        feedback = checker(temp_file.name)

    # Return the feedback as plain text
    return feedback
