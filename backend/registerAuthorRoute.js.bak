const express = require('express');
const router = express.Router();  // Create the router instance

// Assuming you have imported the SQLite database connection somewhere in your app
const db = require('./db');  // Make sure you are importing the db connection properly

// Add this to registerAuthorRoute.js or server.js

router.get('/check-db', (req, res) => {
  db.get('SELECT COUNT(*) AS count FROM authors', [], (err, row) => {
    if (err) {
      console.error("Error accessing the database:", err.message);
      return res.status(500).json({ message: "Database connection failed." });
    }

    console.log("Query result:", row);  // Log the full result to ensure we are getting count

    if (row && row.count !== undefined) {
      res.status(200).json({ count: row.count });  // Ensure count is passed correctly
    } else {
      res.status(500).json({ message: "Failed to retrieve author count." });
    }
  });
});

// POST route to register an author
router.post('/register', (req, res) => {
  const { eth_address, name, affiliation, orcid, ring_name } = req.body;

  // Check if wallet address is already registered
  db.get('SELECT * FROM authors WHERE eth_address = ?', [eth_address], (err, row) => {
    if (err) {
      console.error("Database error:", err.message);
      return res.status(500).json({ message: "Error checking wallet registration." });
    }
    if (row) {
      // Wallet is already registered
      return res.status(400).json({ message: "This wallet is already registered." });
    }

    // Check if name is unique
    db.all('SELECT * FROM authors WHERE name = ?', [name], (err, rows) => {
      if (err) {
        console.error("Database error during name check:", err.message);
        return res.status(500).json({ message: "Error checking author name." });
      }
      if (rows.length > 0) {
        return res.status(400).json({ message: "This name is already taken by another author." });
      }

      // Insert the new author
      const sql = `INSERT INTO authors (eth_address, name, affiliation, orcid, ring_name) VALUES (?, ?, ?, ?, ?)`;
      db.run(sql, [eth_address, name, affiliation || "Independent", orcid || null, ring_name || null], function(err) {
        if (err) {
          console.error("Error during author registration:", err.message);
          return res.status(500).json({ message: "Error registering author" });
        }
        res.status(201).json({ success: true, message: "Registration successful", authorId: this.lastID });
      });
    });
  });
});

module.exports = router;  // Export the router to be used in server.js
