// backend/routes/deweyRoutes.js
import express from "express";

export default function deweyRouter(db) {
  console.log("[DEWEY] Router initializing");

  const router = express.Router();

  router.get("/classes", async (_req, res) => {
    console.log("[DEWEY] GET /classes hit");
    // ... rest as before ...

    try {
      const [rows] = await db
        .promise()
        .query(
          `
          SELECT code, name
          FROM dewey_class
          ORDER BY code ASC
          `
        );

      return res.json({
        ok: true,
        classes: rows || [],
      });
    } catch (e) {
      console.error("GET /dewey/classes error", e);
      return res
        .status(500)
        .json({ ok: false, error: "Server error fetching Dewey classes" });
    }
  });

  // -------------------------------------------------------------
  // GET /api/dewey/divisions/:classCode
  // Return divisions for a given class (e.g. 500 -> 510, 520, ...)
  // Response: { ok: true, divisions: [{ code, name }, ...] }
  // -------------------------------------------------------------
  router.get("/divisions/:classCode", async (req, res) => {
    try {
      const classCode = String(req.params.classCode || "").trim();
      if (!classCode) {
        return res
          .status(400)
          .json({ ok: false, error: "Missing classCode" });
      }

      // Assuming dewey_division schema:
      // code VARCHAR(16), parent_class_code VARCHAR(16), name VARCHAR(255)
      const [rows] = await db
        .promise()
        .query(
          `
          SELECT code, name
          FROM dewey_division
          WHERE parent_class_code = ?
          ORDER BY code ASC
          `,
          [classCode]
        );

      return res.json({
        ok: true,
        divisions: rows || [],
      });
    } catch (e) {
      console.error("GET /dewey/divisions error", e);
      return res
        .status(500)
        .json({ ok: false, error: "Server error fetching Dewey divisions" });
    }
  });

  // -------------------------------------------------------------
  // GET /api/dewey/sections/:divisionCode
  // Return sections for a given division (e.g. 590 -> 591, 592, ...)
  // Response: { ok: true, sections: [{ code, name }, ...] }
  // -------------------------------------------------------------
  router.get("/sections/:divisionCode", async (req, res) => {
    try {
      const divisionCode = String(req.params.divisionCode || "").trim();
      if (!divisionCode) {
        return res
          .status(400)
          .json({ ok: false, error: "Missing divisionCode" });
      }

      // Your dewey_section schema (you pasted):
      // code VARCHAR(32), parent_division_code VARCHAR(16), name VARCHAR(255)
      const [rows] = await db
        .promise()
        .query(
          `
          SELECT code, name
          FROM dewey_section
          WHERE parent_division_code = ?
          ORDER BY code ASC
          `,
          [divisionCode]
        );

      return res.json({
        ok: true,
        sections: rows || [],
      });
    } catch (e) {
      console.error("GET /dewey/sections error", e);
      return res
        .status(500)
        .json({ ok: false, error: "Server error fetching Dewey sections" });
    }
  });

  return router;
}
