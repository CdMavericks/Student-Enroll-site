# main.py
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from student_api import router as student_router   # 👈 ADD THIS

from fastapi.staticfiles import StaticFiles
import os

app = FastAPI(title="ClassSight - Teacher & Student API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# existing cam1 static mount (you already had this)
CAM1_PATH = r"C:\Users\User\Desktop\HACKLOOP-2\camera1\proofs"
print("SERVING CAM1 FROM:", CAM1_PATH)
app.mount("/static/cam1", StaticFiles(directory=CAM1_PATH), name="cam1")


app.include_router(student_router)   # 👈 ADD THIS

@app.get("/")
def root():
    return {"message": "Teacher & Student API running!"}
