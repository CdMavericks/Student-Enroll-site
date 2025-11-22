# student_api.py

from fastapi import APIRouter, HTTPException
from datetime import datetime
import pymysql
import sys

router = APIRouter(prefix="/student", tags=["Student"])


def db():
    return pymysql.connect(
        host="localhost",
        user="root",
        password="ClassSight123!",   # same as teacher_api
        database="classsight_db",
        cursorclass=pymysql.cursors.DictCursor
    )


# ============================================================
# 1. BASIC STUDENT INFO BY USN
# ============================================================
@router.get("/info")
def get_student_info(usn: str):
    try:
        conn = db()
        with conn.cursor() as cur:
            # Take the latest record if duplicates exist
            cur.execute(
                """
                SELECT usn, student_name, student_branch, student_section
                FROM student_info
                WHERE UPPER(usn) = UPPER(%s)
                ORDER BY updated_at DESC
                LIMIT 1
                """,
                (usn,)
            )
            row = cur.fetchone()
        conn.close()

        if not row:
            raise HTTPException(404, detail="Student not found")

        return row

    except Exception as e:
        print("!!! ERROR /student/info:", e, file=sys.stderr)
        raise HTTPException(500, detail=str(e))


# ============================================================
# 2. SUMMARY: OVERALL + PER-SUBJECT
# ============================================================
@router.get("/attendance/summary")
def get_attendance_summary(usn: str):
    """
    Returns:
    {
      "usn": "...",
      "overall": {
        "total_classes": 10,
        "attended": 8,
        "percentage": 80.0
      },
      "by_subject": [
        { "subject": "COD", "total": 4, "attended": 3, "percentage": 75.0 },
        ...
      ]
    }
    """
    try:
        conn = db()
        with conn.cursor() as cur:
            # OVERALL SUMMARY
            cur.execute(
                """
                SELECT 
                    COUNT(*) AS total_classes,
                    SUM(final_status = 'Present') AS attended
                FROM final_attendance
                WHERE UPPER(student_usn) = UPPER(%s)
                """,
                (usn,)
            )
            overall = cur.fetchone()
            total = overall["total_classes"] or 0
            attended = overall["attended"] or 0
            percentage = round(attended * 100.0 / total, 2) if total > 0 else 0.0

            # SUBJECT-WISE SUMMARY
            cur.execute(
                """
                SELECT 
                    tt.subject,
                    COUNT(*) AS total,
                    SUM(fa.final_status = 'Present') AS attended
                FROM final_attendance fa
                JOIN timetable tt ON fa.class_id = tt.class_id
                WHERE UPPER(fa.student_usn) = UPPER(%s)
                GROUP BY tt.subject
                ORDER BY tt.subject
                """,
                (usn,)
            )
            rows = cur.fetchall()

        conn.close()

        by_subject = []
        for r in rows:
            t = r["total"] or 0
            a = r["attended"] or 0
            pct = round(a * 100.0 / t, 2) if t > 0 else 0.0
            by_subject.append({
                "subject": r["subject"],
                "total": t,
                "attended": a,
                "percentage": pct
            })

        return {
            "usn": usn.upper(),
            "overall": {
                "total_classes": total,
                "attended": attended,
                "percentage": percentage
            },
            "by_subject": by_subject
        }

    except Exception as e:
        print("!!! ERROR /student/attendance/summary:", e, file=sys.stderr)
        raise HTTPException(500, detail=str(e))


# ============================================================
# 3. DATE-WISE LIST (with optional filters)
# ============================================================
@router.get("/attendance/list")
def get_attendance_list(
    usn: str,
    start_date: str = None,  # "YYYY-MM-DD"
    end_date: str = None,    # "YYYY-MM-DD"
    subject: str = None
):
    """
    Returns a list like:
    [
      {
        "date": "2025-11-22",
        "weekday": "Monday",
        "subject": "COD",
        "section": "IS-C",
        "start_time": "09:00",
        "end_time": "09:55",
        "status": "Present"
      },
      ...
    ]
    """
    try:
        params = [usn]
        date_filter = ""
        subject_filter = ""

        if start_date and end_date:
            date_filter = " AND fa.date BETWEEN %s AND %s "
            params.extend([start_date, end_date])
        elif start_date:
            date_filter = " AND fa.date >= %s "
            params.append(start_date)
        elif end_date:
            date_filter = " AND fa.date <= %s "
            params.append(end_date)

        if subject:
            subject_filter = " AND tt.subject = %s "
            params.append(subject)

        sql = f"""
            SELECT
                fa.date,
                tt.weekday,
                tt.subject,
                tt.section,
                TIME_FORMAT(tt.start_time, '%%H:%%i') AS start_time,
                TIME_FORMAT(tt.end_time, '%%H:%%i') AS end_time,
                fa.final_status AS status
            FROM final_attendance fa
            JOIN timetable tt ON fa.class_id = tt.class_id
            WHERE UPPER(fa.student_usn) = UPPER(%s)
            {date_filter}
            {subject_filter}
            ORDER BY fa.date DESC, tt.start_time
        """

        conn = db()
        with conn.cursor() as cur:
            cur.execute(sql, params)
            rows = cur.fetchall()
        conn.close()

        return rows

    except Exception as e:
        print("!!! ERROR /student/attendance/list:", e, file=sys.stderr)
        raise HTTPException(500, detail=str(e))
