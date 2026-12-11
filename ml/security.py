import hmac
import os
from typing import Optional

from fastapi import Header, HTTPException


def verify_internal_token(x_internal_token: Optional[str] = Header(default=None)) -> None:
    """Only the Express backend (which holds the shared secret) may call this service."""
    expected = os.getenv("ML_INTERNAL_TOKEN", "")
    if not expected:
        # fail closed when the service is not configured
        raise HTTPException(status_code=503, detail="Service not configured.")
    if not x_internal_token or not hmac.compare_digest(x_internal_token, expected):
        raise HTTPException(status_code=401, detail="Invalid internal token.")


def owner_from_headers(
    x_user_id: Optional[str] = Header(default=None),
    x_patient_id: Optional[str] = Header(default=None),
) -> tuple:
    """The owner always comes from the trusted Express backend (headers), never from a browser."""
    if not x_user_id or not x_patient_id or len(x_user_id) > 64 or len(x_patient_id) > 64:
        raise HTTPException(status_code=400, detail="X-User-Id and X-Patient-Id are required.")
    return x_user_id, x_patient_id
