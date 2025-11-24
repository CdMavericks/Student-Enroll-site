// server.js — FINAL CLEANED, BUG-FIXED, ALL FEATURES KEPT

import express from "express";
import cors from "cors";
import mysql from "mysql2/promise";
import { v2 as cloudinary } from "cloudinary";
import dotenv from "dotenv";

dotenv.config();

/* ---------------------------------------------------------
   ENV VALIDATION
---------------------------------------------------------- */
const requiredEnvs = [
  "CLOUDINARY_CLOUD_NAME",
  "CLOUDINARY_API_KEY",
  "CLOUDINARY_API_SECRET",
  "DB_HOST",
  "DB_USER",
  "DB_NAME",
];

const missing = requiredEnvs.filter((k) => !process.env[k]);
if (missing.length) {
  console.error("❌ Missing ENV variables:", missing.join(", "));
  process.exit(1);
}

/* ---------------------------------------------------------
   EXPRESS
---------------------------------------------------------- */
const app = express();
app.use(cors());
app.use(express.json({ limit: "50mb" }));

/* ---------------------------------------------------------
   CLOUDINARY
---------------------------------------------------------- */
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

/* ---------------------------------------------------------
   MYSQL CONNECT
---------------------------------------------------------- */
const db = await mysql.createConnection({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  port: Number(process.env.DB_PORT || 3306),
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  ssl:
    process.env.DB_SSL === "true" ? { rejectUnauthorized: false } : undefined,
});

console.log("✔️ Connected to MySQL");




/* ---------------------------------------------------------
   TABLES
---------------------------------------------------------- */
await db.execute(`
  CREATE TABLE IF NOT EXISTS enrollments (
    user_id VARCHAR(64) NOT NULL,
    image_url TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    USN VARCHAR(15) NOT NULL,
    PRIMARY KEY (user_id)
);
`);
console.log("✔️ enrollments table ready");

await db.execute(`
  CREATE TABLE IF NOT EXISTS student_info (
    user_id VARCHAR(200) PRIMARY KEY,
    usn VARCHAR(20),
    student_name VARCHAR(255),
    student_branch VARCHAR(50),
    student_section VARCHAR(10),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP
  );
`);
console.log("✔️ student_info table ready");

/* ---------------------------------------------------------
   HELPERS
---------------------------------------------------------- */
function isBase64Image(str) {
  return typeof str === "string" && str.startsWith("data:image");


}


async function verifyUserOwnsUsn(userId, usn) {
  const [rows] = await db.execute(
    `SELECT usn FROM student_info WHERE user_id = ? LIMIT 1`,
    [userId]
  );

  if (!rows.length) return false;

  return rows[0].usn.toUpperCase() === usn.toUpperCase();
}

/* ---------------------------------------------------------
   /enroll — one frontal image
---------------------------------------------------------- */
app.post("/enroll", async (req, res) => {
  try {
    const { userId, usn, studentName, studentBranch, studentSection, image } =
      req.body;

    if (!userId)
      return res.status(400).json({ status: "error", error: "Missing userId" });
    if (!usn)
      return res.status(400).json({ status: "error", error: "Missing usn" });

    if (!image || !isBase64Image(image)) {
      return res.status(400).json({
        status: "error",
        error: "Valid base64 frontal image required",
      });
    }

    const usnSafe = usn.trim().toUpperCase();

    const uploaded = await cloudinary.uploader.upload(image, {
      folder: `face_enrollments/${usnSafe}`,
      public_id: "frontal",
      overwrite: true,
      resource_type: "image",
    });

    const frontalUrl = uploaded.secure_url;

    await db.execute(
      `
      INSERT INTO enrollments
        (user_id, usn,image_url)
      VALUES (?, ?, ?)
      ON DUPLICATE KEY UPDATE
        usn = VALUES(usn),
        image_url= VALUES(image_url),
        created_at = CURRENT_TIMESTAMP;
    `,
      [
        userId,
        usnSafe,
        frontalUrl,
      ]
    );

    return res.json({ status: "success", url_frontal: frontalUrl });
  } catch (err) {
    console.error("ENROLL ERROR:", err);
    return res.status(500).json({ status: "error", error: err.message });
  }
});



/* ---------------------------------------------------------
   /saveStudentInfo — cleans studentName
---------------------------------------------------------- */
app.post("/saveStudentInfo", async (req, res) => {
  try {
    let { userId, usn, studentName, studentBranch, studentSection } = req.body;

    if (!userId || !usn || !studentName || !studentBranch || !studentSection)
      return res.status(400).json({ status: "error", error: "Missing fields" });

    // Remove USN from name automatically
    const fixedName = studentName.replace(usn, "").trim();

    await db.execute(
      `
      INSERT INTO student_info 
        (user_id, usn, student_name, student_branch, student_section)
      VALUES (?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        usn = VALUES(usn),
        student_name = VALUES(student_name),
        student_branch = VALUES(student_branch),
        student_section = VALUES(student_section),
        updated_at = CURRENT_TIMESTAMP
    `,
      [userId, usn, fixedName, studentBranch, studentSection]
    );

    res.json({ status: "success" });
  } catch (err) {
    console.error("SAVE STUDENT INFO ERROR:", err);
    res.status(500).json({ status: "error", error: err.message });
  }
});

/* ---------------------------------------------------------
   /getEnrollment
---------------------------------------------------------- */
app.get("/status", async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId)
      return res.status(400).json({ status: "error", error: "Missing userId" });

    const [infoRows] = await db.execute(
      `SELECT * FROM student_info WHERE user_id = ? LIMIT 1`,
      [userId]
    );

    const [enrollRows] = await db.execute(
      `SELECT * FROM enrollments WHERE user_id = ? LIMIT 1`,
      [userId]
    );

    const profileSaved = infoRows.length > 0;
    const photoEnrolled =
      enrollRows.length > 0 && enrollRows[0].image_url != null;

    return res.json({
      status: "success",
      profileSaved,
      photoEnrolled,
      student_info: profileSaved ? infoRows[0] : null,
      enrollment: enrollRows.length ? enrollRows[0] : null,
    });
  } catch (err) {
    console.error("STATUS ERROR:", err);
    return res.status(500).json({ status: "error", error: err.message });
  }
});


/* ---------------------------------------------------------
   /status — master flow state
---------------------------------------------------------- */
app.get("/status", async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId)
      return res.status(400).json({ status: "error", error: "Missing userId" });

    const [infoRows] = await db.execute(
      `SELECT * FROM student_info WHERE user_id = ? LIMIT 1`,
      [userId]
    );

    const [enrollRows] = await db.execute(
      `SELECT * FROM enrollments WHERE user_id = ? LIMIT 1`,
      [userId]
    );

    const profileSaved = infoRows.length > 0;
    const photoEnrolled =
      enrollRows.length > 0 && enrollRows[0].image_url != null;

    return res.json({
      status: "success",
      profileSaved,
      photoEnrolled,
      student_info: profileSaved ? infoRows[0] : null,
      enrollment: enrollRows.length ? enrollRows[0] : null,
    });
  } catch (err) {
    console.error("STATUS ERROR:", err);
    return res.status(500).json({ status: "error", error: err.message });
  }
});

app.get("/status", async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId)
      return res.status(400).json({ status: "error", error: "Missing userId" });

    const [infoRows] = await db.execute(
      `SELECT * FROM student_info WHERE user_id = ? LIMIT 1`,
      [userId]
    );

    const [enrollRows] = await db.execute(
      `SELECT * FROM enrollments WHERE user_id = ? LIMIT 1`,
      [userId]
    );

    const profileSaved = infoRows.length > 0;
    const photoEnrolled =
      enrollRows.length > 0 && enrollRows[0].image_url != null;

    return res.json({
      status: "success",
      profileSaved,
      photoEnrolled,
      student_info: profileSaved ? infoRows[0] : null,
      enrollment: enrollRows.length ? enrollRows[0] : null,
    });
  } catch (err) {
    console.error("STATUS ERROR:", err);
    return res.status(500).json({ status: "error", error: err.message });
  }
});


app.get("/student/info", async (req, res) => {
  try {
    const { userId, usn } = req.query;

    if (!userId || !usn)
      return res.status(400).json({ error: "Missing userId or usn" });

    const allowed = await verifyUserOwnsUsn(userId, usn);
    if (!allowed)
      return res.status(403).json({ error: "Access denied" });

    const usnSafe = usn.trim().toUpperCase();

    const [rows] = await db.execute(
      `SELECT usn, name AS student_name, class AS student_section
       FROM students
       WHERE usn = ?
       LIMIT 1`,
      [usnSafe]
    );

    if (!rows.length)
      return res.status(404).json({ error: "Student not found" });

    const s = rows[0];

    return res.json({
      usn: s.usn,
      student_name: s.student_name,
      student_branch: s.usn.slice(5, 7),  // CS / IS
      student_section: s.student_section
    });

  } catch (err) {
    console.error("SECURE INFO ERROR:", err);
    return res.status(500).json({ error: err.message });
  }
});

/* ---------------------------------------------------------
   ATTENDANCE ENDPOINTS (Handles Present & Absent)
---------------------------------------------------------- */

// 1. GET ATTENDANCE SUMMARY
app.get("/student/attendance/summary", async (req, res) => {
  try {
    const { userId, usn } = req.query;

    if (!userId || !usn)
      return res.status(400).json({ error: "Missing userId or usn" });

    // (Optional: Add verifyUserOwnsUsn check here)

    const usnSafe = usn.trim().toUpperCase();

    // QUERY: Count 'P' as present, 'A' as absent
    // We assume the column 'attendance' holds 'P' or 'A'
    const [rows] = await db.execute(
      `SELECT 
         course AS subject,
         SUM(CASE WHEN attendance = 'P' THEN 1 ELSE 0 END) AS attended,
         SUM(CASE WHEN attendance = 'A' THEN 1 ELSE 0 END) AS absent
       FROM attendance 
       WHERE usn = ?
       GROUP BY course`,
      [usnSafe]
    );

    let totalClasses = 0;
    let totalAttended = 0;

    const by_subject = rows.map(r => {
      const att = Number(r.attended);
      const abs = Number(r.absent);
      const total = att + abs;

      totalClasses += total;
      totalAttended += att;

      return {
        subject: r.subject,
        attended: att,
        absent: abs,
        total: total,
        percentage: total > 0 ? ((att / total) * 100).toFixed(2) : 0
      };
    });

    const overallPct = totalClasses > 0
      ? ((totalAttended / totalClasses) * 100).toFixed(2)
      : 0;

    return res.json({
      overall: {
        attended: totalAttended,
        total_classes: totalClasses,
        percentage: Number(overallPct)
      },
      by_subject
    });

  } catch (err) {
    console.error("SUMMARY ERROR:", err);
    return res.status(500).json({ error: err.message });
  }
});

// 2. GET ATTENDANCE LIST (Log)
app.get("/student/attendance/list", async (req, res) => {
  try {
    const { userId, usn } = req.query;

    if (!userId || !usn)
      return res.status(400).json({ error: "Missing userId or usn" });

    const usnSafe = usn.trim().toUpperCase();

    // We map 'P' -> 'Present' and 'A' -> 'Absent' for the frontend
    const [rows] = await db.execute(
      `SELECT 
         DATE_FORMAT(entry_time, '%Y-%m-%d') AS date,
         DATE_FORMAT(entry_time, '%W') AS weekday,
         course AS subject,
         DATE_FORMAT(entry_time, '%H:%i') AS start_time,
         -- We approximate end time as +1 hour since we don't have the timetable join
         DATE_FORMAT(ADDTIME(entry_time, '01:00:00'), '%H:%i') AS end_time, 
         CASE 
           WHEN attendance = 'P' THEN 'Present'
           WHEN attendance = 'A' THEN 'Absent'
           ELSE attendance 
         END AS status
       FROM attendance
       WHERE usn = ?
       ORDER BY entry_time DESC`,
      [usnSafe]
    );

    return res.json(rows);

  } catch (err) {
    console.error("LIST ERROR:", err);
    return res.status(500).json({ error: err.message });
  }
});
// app.get("/student/attendance/summary", async (req, res) => {
//   try {
//     const { userId, usn } = req.query;

//     if (!userId || !usn)
//       return res.status(400).json({ error: "Missing userId or usn" });

//     const allowed = await verifyUserOwnsUsn(userId, usn);
//     if (!allowed)
//       return res.status(403).json({ error: "Access denied" });

//     const usnSafe = usn.trim().toUpperCase();

//     // Overall summary
//     const [rows] = await db.execute(
//       `SELECT
//          SUM(fa.final_status = 'Present') AS attended,
//          COUNT(*) AS total_classes
//        FROM final_attendance fa
//        WHERE fa.student_usn = ?`,
//       [usnSafe]
//     );

//     const attended = Number(rows[0].attended || 0);
//     const total = Number(rows[0].total_classes || 0);
//     const percentage = total > 0 ? (attended / total) * 100 : 0;

//     // Subject-wise
//     const [subjects] = await db.execute(
//       `SELECT 
//          tt.subject,
//          SUM(fa.final_status = 'Present') AS attended,
//          COUNT(*) AS total
//        FROM final_attendance fa
//        JOIN timetable tt ON fa.class_id = tt.class_id
//        WHERE fa.student_usn = ?
//        GROUP BY tt.subject`,
//       [usnSafe]
//     );

//     const by_subject = subjects.map(r => ({
//       subject: r.subject,
//       attended: Number(r.attended),
//       total: Number(r.total),
//       percentage: Number(((r.attended / r.total) * 100).toFixed(2))
//     }));

//     return res.json({
//       overall: {
//         attended,
//         total_classes: total,
//         percentage: Number(percentage.toFixed(2)),
//       },
//       by_subject
//     });

//   } catch (err) {
//     console.error("SECURE SUMMARY ERROR:", err);
//     return res.status(500).json({ error: err.message });
//   }
// });

// app.get("/student/attendance/list", async (req, res) => {
//   try {
//     const { userId, usn } = req.query;

//     if (!userId || !usn)
//       return res.status(400).json({ error: "Missing userId or usn" });

//     const allowed = await verifyUserOwnsUsn(userId, usn);
//     if (!allowed)
//       return res.status(403).json({ error: "Access denied" });

//     const usnSafe = usn.trim().toUpperCase();

//     const [rows] = await db.execute(
//       `SELECT 
//          fa.date,
//          tt.weekday,
//          tt.subject,
//          TIME_FORMAT(tt.start_time, '%H:%i') AS start_time,
//          TIME_FORMAT(tt.end_time, '%H:%i') AS end_time,
//          fa.final_status AS status
//        FROM final_attendance fa
//        JOIN timetable tt ON fa.class_id = tt.class_id
//        WHERE fa.student_usn = ?
//        ORDER BY fa.date DESC, tt.start_time ASC`,
//       [usnSafe]
//     );

//     return res.json(rows);

//   } catch (err) {
//     console.error("SECURE LIST ERROR:", err);
//     return res.status(500).json({ error: err.message });
//   }
// });



/* ---------------------------------------------------------
   START
---------------------------------------------------------- */
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`🚀 Server running on port ${PORT}`));
