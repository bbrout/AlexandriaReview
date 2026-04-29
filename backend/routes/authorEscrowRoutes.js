// backend/routes/authorEscrowRoutes.js
import dotenv from "dotenv";
import express from "express";
import Decimal from "decimal.js";

dotenv.config();

const DEBUG = process.env.DEBUG_API === "1";

function dlog(...args) {
  if (DEBUG) {
    console.log("[ESCROW DEBUG]", ...args);
  }
}


export default function authorEscrowRoutes(db) {
  const router = express.Router();

  function getAuthorByWallet(wallet) {
    return new Promise((resolve, reject) => {
      db.query(
        `SELECT id, wallet, orcid_id
         FROM authors
         WHERE wallet = ?`,
        [wallet],
        (err, rows) => {
          if (err) return reject(err);
          resolve(rows[0] || null);
        }
      );
    });
  }

  function getLatestEscrowRow(authorId) {
    return new Promise((resolve, reject) => {
      db.query(
        `SELECT
           id,
           transaction_at,
           running_balance_eth,
           running_locked_eth,
           running_available_eth
         FROM author_escrow_transactions
         WHERE author_id = ?
         ORDER BY transaction_at DESC, id DESC
         LIMIT 1`,
        [authorId],
        (err, rows) => {
          if (err) return reject(err);
          resolve(rows[0] || null);
        }
      );
    });
  }

  function queryAsync(sql, params = []) {
    return new Promise((resolve, reject) => {
      db.query(sql, params, (err, results) => {
        if (err) return reject(err);
        resolve(results);
      });
    });
  }

  function dec(value) {
    if (value === null || value === undefined || value === "") {
      return new Decimal(0);
    }

    let v = String(value).trim();

    // Fix ".01" → "0.01"
    if (v.startsWith(".")) {
      v = "0" + v;
    }

    return new Decimal(v);
  }

  function toFixed18(value) {
    return dec(value).toFixed(18);
  }

  function getPeriodBounds(period) {
    const now = new Date();
    const year = now.getUTCFullYear();
    const month = now.getUTCMonth();

    let start;
    let end;

    if (period === "previous_month") {
      start = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
      end = new Date(Date.UTC(year, month, 1, 0, 0, 0));
    } else if (period === "current_month") {
      start = new Date(Date.UTC(year, month, 1, 0, 0, 0));
      end = new Date(Date.UTC(year, month + 1, 1, 0, 0, 0));
    } else {
      return null;
    }

    const fmt = (d) => d.toISOString().slice(0, 19).replace("T", " ");
    return { start: fmt(start), end: fmt(end) };
  }

  router.get("/api/author/escrow/summary/:wallet", async (req, res) => {
    try {
      const wallet = req.params.wallet?.trim();

      if (!wallet) {
        return res.status(400).json({
          success: false,
          message: "Missing wallet",
        });
      }

      const author = await getAuthorByWallet(wallet);

      if (!author) {
        return res.status(404).json({
          success: false,
          found: false,
          message: "Author not found",
        });
      }

      const latest = await getLatestEscrowRow(author.id);

      if (!latest) {
        return res.json({
          success: true,
          found: true,
          author_id: author.id,
          balance_eth: "0.000000000000000000",
          locked_eth: "0.000000000000000000",
          available_eth: "0.000000000000000000",
          as_of: null,
        });
      }

      return res.json({
        success: true,
        found: true,
        author_id: author.id,
        balance_eth: latest.running_balance_eth,
        locked_eth: latest.running_locked_eth,
        available_eth: latest.running_available_eth,
        as_of: latest.transaction_at,
      });
    } catch (err) {
      console.error("Escrow summary error:", err);
      return res.status(500).json({
        success: false,
        message: "Failed to load escrow summary",
      });
    }
  });

  router.get("/api/author/escrow/transactions/:wallet", async (req, res) => {
    try {
      const wallet = req.params.wallet?.trim();
      const period = (req.query.period || "current_month").trim();

      if (!wallet) {
        return res.status(400).json({
          success: false,
          message: "Missing wallet",
        });
      }

      const author = await getAuthorByWallet(wallet);

      if (!author) {
        return res.status(404).json({
          success: false,
          found: false,
          message: "Author not found",
        });
      }

      let sql = `
        SELECT
          id,
          transaction_at,
          created_by,
          transaction_type,
          source_table,
          source_id,
          debit_eth,
          credit_eth,
          gross_eth,
          gas_eth,
          lock_delta_eth,
          running_balance_eth,
          running_locked_eth,
          running_available_eth,
          notes,
          tx_hash,
          wallet_address
        FROM author_escrow_transactions
        WHERE author_id = ?
      `;

      const params = [author.id];
      const bounds = getPeriodBounds(period);

      if (bounds) {
        sql += ` AND transaction_at >= ? AND transaction_at < ?`;
        params.push(bounds.start, bounds.end);
      }

      sql += ` ORDER BY transaction_at DESC, id DESC`;

      const rows = await queryAsync(sql, params);

      return res.json({
        success: true,
        found: true,
        author_id: author.id,
        period,
        count: rows.length,
        transactions: rows,
      });
    } catch (err) {
      console.error("Escrow transaction list error:", err);
      return res.status(500).json({
        success: false,
        message: "Failed to load escrow transactions",
      });
    }
  });

  router.post("/api/author/escrow/deposit-record", async (req, res) => {
    try {
      const {
        wallet,
        gross_eth,
        credit_eth,
        gas_eth,
        tx_hash,
        wallet_address,
        notes,
        transaction_at,
      } = req.body;

dlog("raw body:", req.body);
dlog("wallet:", wallet);
dlog("gross_eth:", gross_eth);
dlog("credit_eth:", credit_eth);
dlog("gas_eth:", gas_eth);


      if (!wallet || credit_eth === undefined || credit_eth === null) {
        return res.status(400).json({
          success: false,
          message: "Missing wallet or credit_eth",
        });
      }

      const author = await getAuthorByWallet(wallet);

      if (!author) {
        return res.status(404).json({
          success: false,
          message: "Author not found",
        });
      }

      const latest = await getLatestEscrowRow(author.id);
      const oldBalance = latest ? dec(latest.running_balance_eth) : dec(0);
      const oldLocked = latest ? dec(latest.running_locked_eth) : dec(0);

      const credit = dec(credit_eth || 0);
        dlog("parsed credit:", credit.toFixed(18));

      if (credit.lte(0)) {
        return res.status(400).json({
          success: false,
          message: "Deposit credit_eth must be greater than zero",
        });
      }

      const newBalance = oldBalance.plus(credit);
      const newLocked = oldLocked;
      const newAvailable = newBalance.minus(newLocked);
      const txAt = transaction_at || new Date().toISOString().slice(0, 19).replace("T", " ");

      const result = await queryAsync(
        `INSERT INTO author_escrow_transactions (
          author_id,
          transaction_at,
          created_by,
          transaction_type,
          source_table,
          source_id,
          debit_eth,
          credit_eth,
          gross_eth,
          gas_eth,
          lock_delta_eth,
          running_balance_eth,
          running_locked_eth,
          running_available_eth,
          notes,
          tx_hash,
          wallet_address,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
          author.id,
          txAt,
          "system",
          "deposit",
          null,
          null,
          toFixed18(0),
          toFixed18(credit),
          gross_eth != null ? toFixed18(gross_eth) : null,
          gas_eth != null ? toFixed18(gas_eth) : null,
          toFixed18(0),
          toFixed18(newBalance),
          toFixed18(newLocked),
          toFixed18(newAvailable),
          notes || null,
          tx_hash || null,
          wallet_address || null,
        ]
      );

      return res.json({
        success: true,
        message: "Deposit recorded",
        transaction_id: result.insertId,
        balance_eth: toFixed18(newBalance),
        locked_eth: toFixed18(newLocked),
        available_eth: toFixed18(newAvailable),
      });
    } catch (err) {
      console.error("Deposit record error:", err);
      return res.status(500).json({
        success: false,
        message: "Failed to record deposit",
      });
    }
  });

  router.post("/api/author/escrow/withdraw", async (req, res) => {
    try {
      const {
        wallet,
        amount_eth,
        gas_eth,
        tx_hash,
        wallet_address,
        notes,
        transaction_at,
      } = req.body;

      if (!wallet || amount_eth === undefined || amount_eth === null) {
        return res.status(400).json({
          success: false,
          message: "Missing wallet or amount_eth",
        });
      }

      const author = await getAuthorByWallet(wallet);

      if (!author) {
        return res.status(404).json({
          success: false,
          message: "Author not found",
        });
      }

      const latest = await getLatestEscrowRow(author.id);
      const oldBalance = latest ? dec(latest.running_balance_eth) : dec(0);
      const oldLocked = latest ? dec(latest.running_locked_eth) : dec(0);
      const oldAvailable = latest ? dec(latest.running_available_eth) : dec(0);

      const amount = dec(amount_eth || 0);

      if (amount.lte(0)) {
        return res.status(400).json({
          success: false,
          message: "Withdrawal amount must be greater than zero",
        });
      }

      if (amount.gt(oldAvailable)) {
        return res.status(400).json({
          success: false,
          message: "Withdrawal exceeds available escrow",
          available_eth: toFixed18(oldAvailable),
        });
      }

      const newBalance = oldBalance.minus(amount);
      const newLocked = oldLocked;
      const newAvailable = newBalance.minus(newLocked);
      const txAt = transaction_at || new Date().toISOString().slice(0, 19).replace("T", " ");

      const result = await queryAsync(
        `INSERT INTO author_escrow_transactions (
          author_id,
          transaction_at,
          created_by,
          transaction_type,
          source_table,
          source_id,
          debit_eth,
          credit_eth,
          gross_eth,
          gas_eth,
          lock_delta_eth,
          running_balance_eth,
          running_locked_eth,
          running_available_eth,
          notes,
          tx_hash,
          wallet_address,
          created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
          author.id,
          txAt,
          "system",
          "withdrawal",
          null,
          null,
          toFixed18(amount),
          toFixed18(0),
          null,
          gas_eth != null ? toFixed18(gas_eth) : null,
          toFixed18(0),
          toFixed18(newBalance),
          toFixed18(newLocked),
          toFixed18(newAvailable),
          notes || null,
          tx_hash || null,
          wallet_address || null,
        ]
      );

      return res.json({
        success: true,
        message: "Withdrawal recorded",
        transaction_id: result.insertId,
        balance_eth: toFixed18(newBalance),
        locked_eth: toFixed18(newLocked),
        available_eth: toFixed18(newAvailable),
      });
    } catch (err) {
      console.error("Withdrawal error:", err);
      return res.status(500).json({
        success: false,
        message: "Failed to record withdrawal",
      });
    }
  });

  return router;
}
