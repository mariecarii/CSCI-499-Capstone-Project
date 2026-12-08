

from fastapi import FastAPI, UploadFile, File, HTTPException
from pathlib import Path
import shutil
import uuid

from ml_algo_code import run

app = FastAPI()

UPLOAD_FOLDER = Path("uploads")
UPLOAD_FOLDER.mkdir(exist_ok=True)


@app.post("/upload")
async def upload_photo(file: UploadFile = File(...)):

    # Create a unique path for the uploaded photo
    image_path = UPLOAD_FOLDER / f"{uuid.uuid4()}"

    try:
        # Save the uploaded photo
        with image_path.open("wb") as buffer:
            shutil.copyfileobj(file.file, buffer)

        # Pass the photo to your run() function
        feedback = run(str(image_path))

        # Return the string from run()
        return {"feedback": feedback}

    except Exception as e:
        raise HTTPException(
            status_code=500,
            detail=str(e)
        )

    finally:
        # Delete the uploaded photo
        image_path.unlink(missing_ok=True)
        await file.close()
