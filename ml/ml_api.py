"""
ml_api.py
FastAPI microservice for MediCure ML pipeline.
Updates: Now generates scan_id and saves context to DB for Chatbot.
"""

import hmac
import os
import time
import uuid
from fastapi import Depends, FastAPI, File, Header, UploadFile, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from typing import Optional

from pipeline import get_pipeline
from database import save_scan_result

# Logger
try:
    from utils.logger import get_logger
    logger = get_logger(__name__)
except Exception:
    import logging
    logger = logging.getLogger("ml_api")
    if not logger.handlers:
        logger.addHandler(logging.StreamHandler())
    logger.setLevel(logging.INFO)

app = FastAPI(title="MediCure ML Service", version="1.1")

# CORS: this service is internal. Browsers are not allowed unless origins are listed explicitly.
_origins = [o.strip() for o in os.getenv("CORS_ORIGINS", "").split(",") if o.strip()]
if _origins:
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_origins,
        allow_credentials=True,
        allow_methods=["GET", "POST"],
        allow_headers=["*"],
    )


def verify_internal_token(x_internal_token: Optional[str] = Header(default=None)) -> None:
    """Only the Express backend (which holds the shared secret) may call this service."""
    expected = os.getenv("ML_INTERNAL_TOKEN", "")
    if not expected:
        # fail closed when the service is not configured
        raise HTTPException(status_code=503, detail="Service not configured.")
    if not x_internal_token or not hmac.compare_digest(x_internal_token, expected):
        raise HTTPException(status_code=401, detail="Invalid internal token.")


def has_image_signature(data: bytes) -> bool:
    """Checks magic bytes for JPEG or PNG instead of trusting the file name."""
    return data.startswith(b"\xff\xd8\xff") or data.startswith(b"\x89PNG\r\n\x1a\n")

pipeline = get_pipeline()


# -------------------------------------------------------------------
# Root Test Route
# -------------------------------------------------------------------
@app.get("/")
def root():
    return {"message": "MediCure ML microservice running."}


# -------------------------------------------------------------------
# MAIN ENDPOINT: /analyze-image
# -------------------------------------------------------------------
@app.post("/analyze-image", dependencies=[Depends(verify_internal_token)])
async def analyze_medicine_image(
    file: UploadFile = File(...),
    x_user_id: Optional[str] = Header(default=None),
    x_patient_id: Optional[str] = Header(default=None),
):
    """
    Accepts an uploaded image and runs the MediCure pipeline.
    Saves result to DB and returns scan_id for Chatbot integration.
    """

    if not file:
        raise HTTPException(status_code=400, detail="No file uploaded.")

    filename = file.filename.lower()
    if not (
        filename.endswith(".jpg") or 
        filename.endswith(".jpeg") or 
        filename.endswith(".png")
    ):
        raise HTTPException(status_code=400, detail="Unsupported file format. Use JPG/PNG.")

    try:
        logger.info(f"Received file: {file.filename}")

        img_bytes = await file.read()
        if not has_image_signature(img_bytes):
            raise HTTPException(status_code=400, detail="File content is not a JPG/PNG image.")
        start = time.time()

        # 1. Run the ML Pipeline
        result = pipeline.process_image_bytes(img_bytes)
        duration = round(time.time() - start, 4)

        # 2. Generate a Unique ID for this scan
        scan_id = str(uuid.uuid4())

        # --------------------------------------------------------------
        # 3. Extract Medicine Name from AI Parsed JSON
        # --------------------------------------------------------------
        ai_parsed_data: Optional[dict] = result.get("ai_parsed", {})

        medicines_list = ai_parsed_data.get("medicines", [])
        final_med_name = "Unknown Medicine"

        if (
            medicines_list 
            and isinstance(medicines_list, list) 
            and len(medicines_list) > 0
        ):
            first_medicine = medicines_list[0]

            brand = first_medicine.get("brand_name")
            generic = first_medicine.get("generic_name")

            if brand and brand != "":
                final_med_name = brand
            elif generic and generic != "":
                final_med_name = generic

        # --------------------------------------------------------------
        # 4. Save Scan Result to Database (Chatbot memory)
        # --------------------------------------------------------------
        try:
            save_scan_result(scan_id, final_med_name, result, x_user_id, x_patient_id)
            logger.info(f"Saved scan context to DB: {scan_id} ({final_med_name})")
        except Exception as db_err:
            logger.error(f"Failed to save to DB (Chatbot won't work for this scan): {db_err}")
            # User still receives result, so do not raise

        logger.info(f"Pipeline completed in {duration}s")

        # 5. Return API Response
        return {
            "success": True,
            "scan_id": scan_id,
            "duration": duration,
            "data": result
        }

    except HTTPException:
        raise
    except Exception as e:
        logger.error(f"Error processing image: {e}")
        raise HTTPException(status_code=500, detail="Image processing failed.")
