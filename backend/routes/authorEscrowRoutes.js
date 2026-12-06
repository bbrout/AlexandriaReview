import { requireTrustedOrigin } from "../lib/services/wallet-authorization.js";
// backend/routes/authorEscrowRoutes.js
import dotenv from "dotenv";
import express from "express";
import Decimal from "decimal.js";
import { ethers } from "ethers";

dotenv.config();

const DEBUG = process.env.DEBUG_API === "1";

function dlog(...args) {
  if (DEBUG) {
    console.log("[ESCROW DEBUG]", ...args);
  }
}



const depositEventInterface = new ethers.Interface([
  "event Deposited(address indexed author, uint256 amount)",
]);

export async function verifySepoliaDeposit(txHash, authorWallet) {
  if (!ethers.isHexString(txHash, 32)) {
    throw new Error("Invalid transaction hash");
  }

  const rpcUrl = process.env.RPC_URL;
  const contractAddress = process.env.ESCROW_CONTRACT_ADDRESS;

  if (!rpcUrl || !ethers.isAddress(contractAddress)) {
    throw new Error("Escrow blockchain configuration missing");
  }

  const provider = new ethers.JsonRpcProvider(rpcUrl);

  try {
    const network = await provider.getNetwork();
    if (network.chainId !== 11155111n) {
      throw new Error("RPC is not connected to Sepolia");
    }

    const tx = await provider.getTransaction(txHash);
    const receipt = await provider.getTransactionReceipt(txHash);

    if (!tx || !receipt || receipt.status !== 1) {
      throw new Error("Deposit transaction is not confirmed");
    }

    if (
      !tx.to ||
      ethers.getAddress(tx.to) !== ethers.getAddress(contractAddress) ||
      ethers.getAddress(tx.from) !== ethers.getAddress(authorWallet)
    ) {
      throw new Error("Deposit sender or destination does not match");
    }

    const depositEvents = receipt.logs
      .filter(log =>
        ethers.getAddress(log.address) === ethers.getAddress(contractAddress)
      )
      .map(log => {
        try {
          return depositEventInterface.parseLog(log);
        } catch {
          return null;
        }
      })
      .filter(event => event?.name === "Deposited");

    if (depositEvents.length !== 1) {
      throw new Error("Expected exactly one Deposited event");
    }

    const event = depositEvents[0];

    if (
      ethers.getAddress(event.args.author) !== ethers.getAddress(authorWallet) ||
      event.args.amount <= 0n ||
      event.args.amount !== tx.value
    ) {
      throw new Error("Deposit event does not match transaction");
    }

    return {
      amountWei: event.args.amount,
      amountEth: ethers.formatEther(event.args.amount),
      wallet: ethers.getAddress(event.args.author),
      txHash: tx.hash,
    };
  } finally {
    provider.destroy();
  }
}


const withdrawalEventInterface = new ethers.Interface([
  "event Withdrawn(address indexed author, uint256 amount)",
]);

export async function verifySepoliaWithdrawal(txHash, authorWallet) {
  if (!ethers.isHexString(txHash, 32)) {
    throw new Error("Invalid withdrawal transaction hash");
  }

  const rpcUrl = process.env.RPC_URL;
  const contractAddress = process.env.ESCROW_CONTRACT_ADDRESS;

  if (!rpcUrl || !ethers.isAddress(contractAddress) ||
      !ethers.isAddress(authorWallet)) {
    throw new Error("Invalid withdrawal verification configuration");
  }

  const provider = new ethers.JsonRpcProvider(rpcUrl);

  try {
    const network = await provider.getNetwork();
    if (network.chainId !== 11155111n) {
      throw new Error("RPC is not connected to Sepolia");
    }

    const tx = await provider.getTransaction(txHash);
    const receipt = await provider.getTransactionReceipt(txHash);

    if (!tx || !receipt || receipt.status !== 1 ||
        receipt.blockNumber == null) {
      throw new Error("Withdrawal transaction is not confirmed");
    }

    const expectedContract = ethers.getAddress(contractAddress);
    const expectedAuthor = ethers.getAddress(authorWallet);

    if (ethers.getAddress(tx.from) !== expectedAuthor ||
        tx.value !== 0n) {
      throw new Error("Withdrawal transaction sender or value does not match");
    }

    const isDirect =
      tx.to && ethers.getAddress(tx.to) === expectedContract;

    let directAmount = null;

    if (isDirect) {
      const parsedCall = new ethers.Interface([
        "function withdraw(uint256 amount)"
      ]).parseTransaction({ data: tx.data, value: tx.value });

      if (!parsedCall || parsedCall.name !== "withdraw") {
        throw new Error("Transaction did not call withdraw");
      }

      directAmount = parsedCall.args.amount;
    } else {
      // MetaMask may execute the escrow call through an intermediary.
      // Require a nonempty contract-call destination and calldata.
      if (!tx.to || tx.data.length <= 10) {
        throw new Error("Invalid intermediary withdrawal transaction");
      }
    }

    const events = receipt.logs
      .filter(log =>
        ethers.getAddress(log.address) === expectedContract
      )
      .map(log => {
        try {
          return withdrawalEventInterface.parseLog(log);
        } catch {
          return null;
        }
      })
      .filter(event => event?.name === "Withdrawn");

    if (events.length !== 1) {
      throw new Error("Expected exactly one Withdrawn event");
    }

    const event = events[0];

    if (ethers.getAddress(event.args.author) !== expectedAuthor ||
        event.args.amount <= 0n ||
        (isDirect && event.args.amount !== directAmount)) {
      throw new Error("Withdrawal event does not match transaction");
    }

    return {
      amountWei: event.args.amount,
      amountEth: ethers.formatEther(event.args.amount),
      wallet: expectedAuthor,
      txHash: tx.hash,
    };
  } finally {
    provider.destroy();
  }
}

export default function authorEscrowRoutes(db, deps = {}) {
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
         ORDER BY id DESC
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

  function withDbTransaction(work) {
    return new Promise((resolve, reject) => {
      db.getConnection((connectionError, connection) => {
        if (connectionError) return reject(connectionError);

        const query = (sql, params = []) =>
          new Promise((resolveQuery, rejectQuery) => {
            connection.query(sql, params, (err, result) => {
              if (err) return rejectQuery(err);
              resolveQuery(result);
            });
          });

        const rollback = (error) => {
          connection.rollback((rollbackError) => {
            connection.release();
            if (rollbackError) {
              console.error("Database rollback error:", rollbackError);
            }
            reject(error);
          });
        };

        connection.beginTransaction(async (beginError) => {
          if (beginError) {
            connection.release();
            return reject(beginError);
          }

          let result;
          try {
            result = await work(query);
          } catch (error) {
            return rollback(error);
          }

          connection.commit((commitError) => {
            if (commitError) return rollback(commitError);
            connection.release();
            resolve(result);
          });
        });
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

  router.get("/api/author/escrow/summary/:wallet",
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.params.wallet
    }),
    async (req, res) => {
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

  router.get("/api/author/escrow/transactions/:wallet",
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.params.wallet
    }),
    async (req, res) => {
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

  router.post("/api/author/escrow/deposit-record",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.body?.wallet
    }),
    async (req, res) => {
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


      if (!wallet || !tx_hash) {
        return res.status(400).json({
          success: false,
          message: "Missing wallet or blockchain transaction hash",
        });
      }

      const author = await getAuthorByWallet(wallet);

      if (!author) {
        return res.status(404).json({
          success: false,
          message: "Author not found",
        });
      }

      // The blockchain, not the browser, establishes the deposit amount.
      const verifiedDeposit = await verifySepoliaDeposit(tx_hash, author.wallet);

      const recorded = await withDbTransaction(async (query) => {
        // Serialize ledger additions for this author.
        const authorRows = await query(
          "SELECT id FROM authors WHERE id = ? FOR UPDATE",
          [author.id]
        );

        if (authorRows.length !== 1) {
          throw new Error("Author disappeared during deposit recording");
        }

        // Check again under the lock to prevent concurrent duplicate credits.
        const existingRows = await query(
          `SELECT id, author_id, transaction_type
           FROM author_escrow_transactions
           WHERE tx_hash = ?
           LIMIT 1`,
          [verifiedDeposit.txHash]
        );

        if (existingRows.length) {
          const existing = existingRows[0];

          if (Number(existing.author_id) !== Number(author.id)) {
            return { conflict: true };
          }

          return {
            already_recorded: true,
            transaction_id: existing.id,
            transaction_type: existing.transaction_type,
          };
        }

        const latestRows = await query(
          `SELECT running_balance_eth, running_locked_eth
           FROM author_escrow_transactions
           WHERE author_id = ?
           ORDER BY id DESC
           LIMIT 1`,
          [author.id]
        );

        const latest = latestRows[0];
        const oldBalance = latest ? dec(latest.running_balance_eth) : dec(0);
        const oldLocked = latest ? dec(latest.running_locked_eth) : dec(0);

        const credit = dec(verifiedDeposit.amountEth);
        if (credit.lte(0)) {
          throw new Error("Verified deposit must be positive");
        }

        const newBalance = oldBalance.plus(credit);
        const newLocked = oldLocked;
        const newAvailable = newBalance.minus(newLocked);

        const result = await query(
          `INSERT INTO author_escrow_transactions (
            author_id, transaction_at, created_by, transaction_type,
            source_table, source_id, debit_eth, credit_eth,
            gross_eth, gas_eth, lock_delta_eth,
            running_balance_eth, running_locked_eth,
            running_available_eth, notes, tx_hash,
            wallet_address, created_at
          ) VALUES (?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
          [
            author.id,
            "system",
            "deposit",
            null,
            null,
            toFixed18(0),
            toFixed18(credit),
            toFixed18(credit),
            null,
            toFixed18(0),
            toFixed18(newBalance),
            toFixed18(newLocked),
            toFixed18(newAvailable),
            "Verified Sepolia escrow deposit",
            verifiedDeposit.txHash,
            verifiedDeposit.wallet,
          ]
        );

        return {
          transaction_id: result.insertId,
          balance_eth: toFixed18(newBalance),
          locked_eth: toFixed18(newLocked),
          available_eth: toFixed18(newAvailable),
        };
      });

      if (recorded.conflict) {
        return res.status(409).json({
          success: false,
          message: "Transaction hash belongs to another author",
        });
      }

      if (recorded.already_recorded) {
        return res.json({
          success: true,
          ...recorded,
          message: "Blockchain transaction already recorded",
        });
      }

      return res.json({
        success: true,
        message: "Deposit recorded",
        ...recorded,
      });
    } catch (err) {
      console.error("Deposit record error:", err);
      return res.status(500).json({
        success: false,
        message: "Failed to record deposit",
      });
    }
  });

  router.post("/api/author/escrow/withdraw",
    requireTrustedOrigin,
    deps.walletAuthorization.requireIdentity("author", {
        walletFrom: req => req.body?.wallet
    }),
    async (req, res) => {
    try {
      const { wallet, tx_hash } = req.body || {};

      if (!wallet || !tx_hash) {
        return res.status(400).json({
          success: false,
          message: "Missing wallet or blockchain transaction hash",
        });
      }

      const author = await getAuthorByWallet(wallet);

      if (!author) {
        return res.status(404).json({
          success: false,
          message: "Author not found",
        });
      }

      // Blockchain establishes the actual withdrawal amount.
      const verified = await verifySepoliaWithdrawal(tx_hash, author.wallet);

      const recorded = await withDbTransaction(async (query) => {
        // Serialize ledger additions for this author.
        const authorRows = await query(
          "SELECT id FROM authors WHERE id = ? FOR UPDATE",
          [author.id]
        );

        if (authorRows.length !== 1) {
          throw new Error("Author disappeared during withdrawal recording");
        }

        // A confirmed transaction must never be debited twice.
        const existingRows = await query(
          `SELECT id, author_id, transaction_type
           FROM author_escrow_transactions
           WHERE tx_hash = ?
           LIMIT 1`,
          [verified.txHash]
        );

        if (existingRows.length) {
          const existing = existingRows[0];

          if (Number(existing.author_id) !== Number(author.id) ||
              existing.transaction_type !== "withdrawal") {
            return { conflict: true };
          }

          return {
            already_recorded: true,
            transaction_id: existing.id,
          };
        }

        const latestRows = await query(
          `SELECT running_balance_eth, running_locked_eth
           FROM author_escrow_transactions
           WHERE author_id = ?
           ORDER BY id DESC
           LIMIT 1`,
          [author.id]
        );

        const latest = latestRows[0];
        const oldBalance = latest ? dec(latest.running_balance_eth) : dec(0);
        const oldLocked = latest ? dec(latest.running_locked_eth) : dec(0);

        const debit = dec(verified.amountEth);

        if (debit.lte(0)) {
          throw new Error("Verified withdrawal must be positive");
        }

        const newBalance = oldBalance.minus(debit);
        const newLocked = oldLocked;
        const newAvailable = newBalance.minus(newLocked);

        const result = await query(
          `INSERT INTO author_escrow_transactions (
            author_id, transaction_at, created_by, transaction_type,
            source_table, source_id, debit_eth, credit_eth,
            gross_eth, gas_eth, lock_delta_eth,
            running_balance_eth, running_locked_eth,
            running_available_eth, notes, tx_hash,
            wallet_address, created_at
          ) VALUES (?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
          [
            author.id,
            "system",
            "withdrawal",
            null,
            null,
            toFixed18(debit),
            toFixed18(0),
            null,
            null,
            toFixed18(0),
            toFixed18(newBalance),
            toFixed18(newLocked),
            toFixed18(newAvailable),
            newAvailable.lt(0)
              ? "Verified Sepolia withdrawal; WARNING: locked funds exceed remaining balance"
              : "Verified Sepolia escrow withdrawal",
            verified.txHash,
            verified.wallet,
          ]
        );

        return {
          transaction_id: result.insertId,
          balance_eth: toFixed18(newBalance),
          locked_eth: toFixed18(newLocked),
          available_eth: toFixed18(newAvailable),
          shortfall: newAvailable.lt(0),
        };
      });

      if (recorded.conflict) {
        return res.status(409).json({
          success: false,
          message: "Transaction hash conflicts with an existing ledger entry",
        });
      }

      if (recorded.already_recorded) {
        return res.json({
          success: true,
          ...recorded,
          message: "Withdrawal already recorded",
        });
      }

      return res.json({
        success: true,
        message: "Withdrawal recorded",
        ...recorded,
      });
    } catch (err) {
      console.error("Withdrawal recording error:", err);
      return res.status(500).json({
        success: false,
        message: "Failed to verify or record withdrawal",
      });
    }
  });

  return router;
}
