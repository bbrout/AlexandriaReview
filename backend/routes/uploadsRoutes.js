// uploadsRoutes.js
const express = require("express");
const router = express.Router();

const multer = require("multer");
const path = require("path");
const fs = require("fs");

// Ensure uploads directory exists
const uploadDir = path.join(__dirname, "../uploads");
if (!fs.existsSync(uploadDir)) {
  fs.mkdirSync(uploadDir);
}

// Configure Multer storage
const storage = multer.diskStorage({
  destination: function (req, file, cb) {
    cb(null, uploadDir);
  },
  filename: function (req, file, cb) {
    cb(null, Date.now() + "_" + file.originalname);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 }, // 20 MB
});

// Middleware to trace raw request data (before multer)
router.use((req, res, next) => {
  console.log("🧵 Incoming raw request:");
  req.on("data", (chunk) => {
    console.log("🧱 chunk:", chunk.length);
  });
  req.on("end", () => {
    console.log("✅ Request stream ended");
    next();
  });
});

// Upload route
router.post("/test-upload-trigger", upload.single("paper"), (req, res) => {
  console.log("📥 Route hit! Fields:");
  console.log("body:", req.body);
  console.log("file:", req.file);

  if (!req.file) {
    return res.status(400).json({ error: "No file received." });
  }

  res.json({ message: "Upload successful", filename: req.file.filename });
});

// Catch multer-specific errors
router.use((err, req, res, next) => {
  console.error("❌ Multer error middleware caught:", err.message);
  res.status(500).json({ error: "Upload middleware failed: " + err.message });
});

console.log("✅ uploadsRoutes.js loaded");
module.exports = router;
