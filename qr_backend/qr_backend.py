# qr_backend.py

import time
import hmac
import hashlib
import base64
import pymysql
from datetime import datetime
from fastapi import FastAPI, HTTPException

from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

# ============================================================
# CONFIG
# ============================================================

SECRET_KEY = b"CLASS_SIGHT_QR_SECRET"
TOKEN_VALIDITY_SECONDS = 10   # QR lifetime

DB_CONFIG = {
    "host": "localhost",
    "user": "root",
    "password": "ClassSight123!",
    "database": "classsight_db",
    "cursorclass": pymysql.cursors.DictCursor
}

# ============================================================
# FASTAPI INIT
# ============================================================

app = FastAPI(title="ClassSight QR Attendance Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],  
    allow_headers=["*"],
)



# ============================================================
# DB helper
# ============================================================

def db():
    return pymysql.connect(**DB_CONFIG)

# ============================================================
# TOKEN HELPERS
# ============================================================

def sign_message(msg: str):
    return hmac.new(SECRET_KEY, msg.encode(), hashlib.sha256).hexdigest()

def generate_token(usn, class_id):
    now = int(time.time())
    expires = now + TOKEN_VALIDITY_SECONDS

    payload = f"{usn}|{class_id}|{now}"
    sig = sign_message(payload)

    token_raw = f"{payload}|{sig}"
    token_encoded = base64.urlsafe_b64encode(token_raw.encode()).decode()

    return token_encoded, now, expires

# ============================================================
# REQUEST MODELS
# ============================================================

class ReqGenerateQR(BaseModel):
    user_id: str

class ReqRedeemQR(BaseModel):
    token_value: str

# ============================================================
# 1️⃣ GENERATE QR
# ============================================================

@app.options("/{full_path:path}")
async def options_handler(full_path: str):
    return {}


@app.post("/api/qr/generate")
def generate_qr(req: ReqGenerateQR):
    
    con = db()
    cur = con.cursor()

    # TEMPORARY: test mode — map user_id → usn directly
    usn = req.user_id
    section = "C"   # or A/B/C based on your testing


    # # fetch student info
    # cur.execute("SELECT usn, student_section FROM student_info WHERE user_id=%s", (req.user_id,))
    # row = cur.fetchone()

    # if not row:
    #     raise HTTPException(404, "User not found")

    # usn = row["usn"]
    # section = row["student_section"]

    # check active class right now
    now = datetime.now()
    weekday = now.strftime("%A")

    cur.execute("""
        SELECT class_id FROM timetable
        WHERE section=%s
        AND weekday=%s
        AND start_time <= %s AND end_time >= %s
    """, (section, weekday, now.time(), now.time()))

    cls = cur.fetchone()
    if not cls:
    # FORCE TEST MODE — always use class_id = 8
        class_id = 8
    else:
        class_id = cls["class_id"]

        class_id = cls["class_id"]

    # check existing token
    cur.execute("""
        SELECT * FROM qr_tokens
        WHERE student_usn=%s AND class_id=%s
        AND status='active' AND expires_at > NOW()
    """, (usn, class_id))

    old = cur.fetchone()
    if old:
        remaining = int((old["expires_at"] - datetime.now()).total_seconds())
        return {
            "status": "ok",
            "token_value": old["token_value"],
            "expires_in": remaining
        }

    # generate new token
    token, issued, expires = generate_token(usn, class_id)

    cur.execute("""
        INSERT INTO qr_tokens(token_value, student_usn, class_id, issued_at, expires_at, status)
        VALUES (%s, %s, %s, FROM_UNIXTIME(%s), FROM_UNIXTIME(%s), 'active')
    """, (token, usn, class_id, issued, expires))

    con.commit()

    return {
        "status": "ok",
        "token_value": token,
        "expires_in": TOKEN_VALIDITY_SECONDS
    }

# ============================================================
# 2️⃣ REDEEM QR (scan from phone)
# ============================================================

@app.post("/api/qr/redeem")
def redeem_qr(req: ReqRedeemQR):
    token_raw = req.token_value

    # decode base64
    try:
        decoded = base64.urlsafe_b64decode(token_raw.encode()).decode()
    except:
        raise HTTPException(400, "Invalid token")

    parts = decoded.split("|")
    if len(parts) != 4:
        raise HTTPException(400, "Corrupted token")

    usn, class_id, issued, sig = parts
    issued = int(issued)

    # validate signature
    expected_sig = sign_message(f"{usn}|{class_id}|{issued}")
    if sig != expected_sig:
        raise HTTPException(401, "Signature mismatch")

    # check expiry
    if time.time() > issued + TOKEN_VALIDITY_SECONDS:
        raise HTTPException(400, "Token expired")

    # mark attendance
    con = db()
    cur = con.cursor()

    # check if already done for today
    cur.execute("""
        SELECT 1 FROM attendance
        WHERE student_usn=%s AND class_id=%s AND date=CURDATE()
    """, (usn, class_id))

    if cur.fetchone():
        return {"status": "already_marked"}

    # insert attendance
    cur.execute("""
        INSERT INTO attendance(student_usn, class_id, date, time)
        VALUES (%s, %s, CURDATE(), CURTIME())
    """, (usn, class_id))

    # deactivate token
    cur.execute("""
        UPDATE qr_tokens SET status='used'
        WHERE token_value=%s
    """, (token_raw,))

    con.commit()

    return {"status": "success", "usn": usn, "class_id": class_id}

# ============================================================
# RUN SERVER
# ============================================================
if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="0.0.0.0", port=5005)
