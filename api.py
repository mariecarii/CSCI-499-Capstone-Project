

from fastapi import FastAPI, UploadFile, File
from fastapi.responses import PlainTextResponse
import tempfile

from run_on_upload import run

app = FastAPI()


@app.post("/upload", response_class=PlainTextResponse)
async def upload_photo(file: UploadFile = File(...)):

    # Read the uploaded photo
    image_data = await file.read()

    # Create a temporary file for the photo
    with tempfile.NamedTemporaryFile(suffix=".jpg") as temp_file:

        # Write the photo to the temporary file
        temp_file.write(image_data)
        temp_file.flush()

        # Pass the photo to your run() function
        feedback = run(temp_file.name)

    # Return the feedback as plain text
    return feedback