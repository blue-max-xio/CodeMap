import os
from fastapi import APIRouter

router = APIRouter(prefix="/payments")
DB_URL = os.environ["DB_URL"]

@router.post("/charge")
def charge(payload: dict):
    return {"charged": payload["amount"], "db": DB_URL}
