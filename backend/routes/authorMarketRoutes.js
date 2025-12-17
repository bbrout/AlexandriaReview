// backend/routes/authorMarketRoutes.js
import express from "express";

export default function authorMarketRouter(db) {
  const router = express.Router();

  const q = (sql, params = []) =>
    new Promise((resolve, reject) =>
      db.query(sql, params, (err, rows) => (err ? reject(err) : resolve(rows)))
    );

  // GET /api/author/market/browse?class_code=500&division_code=520&section_code=523
  router.get("/market/browse", async (req, res) => {
    try {
      const class_code = String(req.query.class_code || "").trim();
      const division_code = String(req.query.division_code || "").trim();
      const section_code = String(req.query.section_code || "").trim();

      if (!class_code || !division_code) {
        return res.status(400).json({
          ok: false,
          error: "missing_required_params",
          required: ["class_code", "division_code"],
        });
      }

      // We store categories_json as JSON string like:
      // { class_code, division_code, section_codes:[...], ... }
      //
      // Match rules:
      // - Must match class_code
      // - Must match division_code
      // - If section_code provided:
      //     return contracts where section_codes includes it
      //     OR section_codes is empty (meaning "all sections")
      //
      const params = [];
      let where = `
        c.contract_status = 'active'
        AND JSON_UNQUOTE(JSON_EXTRACT(c.categories_json, '$.class_code')) = ?
        AND JSON_UNQUOTE(JSON_EXTRACT(c.categories_json, '$.division_code')) = ?
      `;
      params.push(class_code, division_code);

      if (section_code) {
        where += `
          AND (
            JSON_CONTAINS(
              COALESCE(JSON_EXTRACT(c.categories_json, '$.section_codes'), JSON_ARRAY()),
              JSON_QUOTE(?)
            )
            OR JSON_LENGTH(COALESCE(JSON_EXTRACT(c.categories_json, '$.section_codes'), JSON_ARRAY())) = 0
          )
        `;
        params.push(section_code);
      }

      // Return journals with count of distinct reviewers available under active contracts in that category
      const rows = await q(
        `
        SELECT
          j.id AS journal_id,
          j.name AS journal_name,
          j.slug,
          j.status AS journal_status,
          j.ojs_base_url,
          COUNT(DISTINCT c.reviewer_id) AS reviewer_count
        FROM reviewer_journal_contracts c
        JOIN journals j ON j.id = c.journal_id
        WHERE ${where}
        GROUP BY j.id, j.name, j.slug, j.status, j.ojs_base_url
        ORDER BY reviewer_count DESC, j.name ASC
        `,
        params
      );

      return res.json({
        ok: true,
        query: { class_code, division_code, section_code: section_code || null },
        journals: rows || [],
      });
    } catch (err) {
      console.error("[authorMarket] browse error", err);
      return res.status(500).json({ ok: false, error: "server_error" });
    }
  });

  return router;
}
