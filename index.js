// api/index.js — Adapted for Vercel Serverless

import express from "express";
import cors from "cors";
import mysql from "mysql2/promise";
import { v2 as cloudinary } from "cloudinary";
import dotenv from "dotenv"; // Vercel handles .env files, but this is fine

dotenv.config(); // Load environment variables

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

// This check is good for local dev, but on Vercel, it's better to let it fail
// and check the Vercel logs, as process.exit(1) can be abrupt.
// const missing = requiredEnvs.filter((k) => !process.env[k]);
// if (missing.length) {
//   console.error("❌ Missing ENV variables:", missing.join(", "));
//   process.exit(1);
// }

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
   MYSQL CONNECTION MANAGER (Serverless-friendly)
---------------------------------------------------------- */
// In a serverless environment, we cache the connection promise
// to reuse it across function invocations for better performance.
let dbConnectionPromise = null;

function getDbConnection() {
  if (!dbConnectionPromise) {
    console.log("🆕 Creating new DB connection promise.");
    dbConnectionPromise = mysql.createConnection({
      host: process.env.DB_HOST,
      user: process.env.DB_USER,
      port: Number(process.env.DB_PORT || 3306),
      password: process.env.DB_PASSWORD,
      database: process.env.DB_NAME,
      ssl:
        process.env.DB_SSL === "true" ? { rejectUnauthorized: false } : undefined,
    });
  }
  return dbConnectionPromise;
}

/* ---------------------------------------------------------
   TABLES
// IMPORTANT: Table creation should NOT be part of your serverless function.
// This code runs on every request (or cold start).
// You should run these CREATE TABLE statements directly on your
// database (e.g., using a database GUI or CLI) one time only.
// I have removed them from this file.

/* ---------------------------------------------------------
   HELPERS
---------------------------------------------------------- */
function isBase64Image(str) {
  return typeof str === "string" && str.startsWith("data:image");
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

    const db = await getDbConnection();

    await db.execute(
      `
      INSERT INTO enrollments
        (user_id, usn, student_name, student_branch, student_section,
         url_frontal, url_left, url_right, url_up, url_down)
      VALUES (?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL)
      ON DUPLICATE KEY UPDATE
        usn = VALUES(usn),
        student_name = VALUES(student_name),
        student_branch = VALUES(student_branch),
        student_section = VALUES(student_section),
        url_frontal = VALUES(url_frontal),
        url_left = NULL,
        url_right = NULL,
        url_up = NULL,
        url_down = NULL,
        updated_at = CURRENT_TIMESTAMP;
    `,
      [
        userId,
        usnSafe,
        studentName || null,
        studentBranch || null,
        studentSection || null,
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

    const db = await getDbConnection();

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
app.get("/getEnrollment", async (req, res) => {
  try {
    const userId = req.query.userId;
    if (!userId)
      return res.status(400).json({ status: "error", error: "Missing userId" });

    const db = await getDbConnection();

    const [rows] = await db.execute(
      `SELECT user_id, usn, student_name, student_branch, student_section, url_frontal
       FROM enrollments WHERE user_id = ? LIMIT 1`,
      [userId]
    );

    if (!rows.length) return res.json({ status: "error", error: "not_found" });

    return res.json({ status: "success", ...rows[0] });
  } catch (err) {
    console.error("GET ENROLLMENT ERROR:", err);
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
      enrollRows.length > 0 && enrollRows[0].url_frontal != null;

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
   EXPORT FOR VERCEL
---------------------------------------------------------- */
// Vercel handles the server creation and listening. We just need to export the app.
export default app;
