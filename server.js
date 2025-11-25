import dotenv from "dotenv";
dotenv.config();

import express from "express";
import cors from "cors";
import pg from "pg";

const { Pool } = pg;

const app = express();
app.use(cors());
app.use(express.json());

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

const CODE_REGEX = /^[A-Za-z0-9]{6,8}$/;

app.get("/healthz", (req, res) => {
  res.json({ ok: true, version: "1.0" });
});

function isValidURL(url) {
  try {
    const parsed = new URL(url);

    // Only allow http or https URLs
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return false;
    }

    // Optional: check hostname has at least one dot (example.com)
    if (!parsed.hostname.includes(".")) {
      return false;
    }

    return true;
  } catch (err) {
    return false;
  }
}


app.post("/api/links", async (req, res) => {
  const { code, target_url } = req.body;

  // Check required field
  if (!target_url) {
    return res.status(400).json({ error: "Target_url is required" });
  }

  // Validate URL format
  if (!isValidURL(target_url)) {
    return res.status(400).json({ error: "Invalid URL format" });
  }

  let finalCode = code;

  // Validate or generate short code
  if (finalCode) {
    if (!CODE_REGEX.test(finalCode)) {
      return res.status(400).json({ error: "Invalid code format" });
    }
  } else {
    finalCode = generateCode(6);
  }

  try {
    const query = `
      INSERT INTO links (code, target_url)
      VALUES ($1, $2)
      RETURNING code, target_url, clicks, last_clicked, created_at;
    `;

    const { rows } = await pool.query(query, [finalCode, target_url]);
    return res.status(201).json(rows[0]);
  } catch (err) {
    if (err.code === "23505") {
      return res.status(409).json({ error: "Short code already exists" });
    }
    console.error(err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

app.get("/api/links", async (req, res) => {
  try {
    const { rows } = await pool.query(
      "SELECT code, target_url, clicks, last_clicked, created_at FROM links ORDER BY created_at DESC"
    );
    res.json(rows);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.get("/api/links/:code", async (req, res) => {
  const { code } = req.params;

  try {
    const { rows } = await pool.query(
      "SELECT code, target_url, clicks, last_clicked, created_at FROM links WHERE code = $1 LIMIT 1",
      [code]
    );

    if (rows.length === 0) return res.status(404).json({ error: "Not found" });

    res.json(rows[0]);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.delete("/api/links/:code", async (req, res) => {
  const { code } = req.params;

  try {
    const result = await pool.query("DELETE FROM links WHERE code = $1", [
      code,
    ]);

    if (result.rowCount === 0)
      return res.status(404).json({ error: "Not found" });

    res.status(204).send();
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

app.get("/api/links/update/:code", async (req, res) => {
  const { code } = req.params;

  try {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const result = await client.query(
        "SELECT target_url FROM links WHERE code = $1 FOR UPDATE",
        [code]
      );

      if (result.rowCount === 0) {
        await client.query("ROLLBACK");
        return res.status(404).json({ error: "Not found" });
      }

      const targetURL = result.rows[0].target_url;

      const updated = await client.query(
        `UPDATE links 
         SET clicks = clicks + 1, last_clicked = NOW() 
         WHERE code = $1
         RETURNING code, target_url, clicks, last_clicked, created_at`,
        [code]
      );

      await client.query("COMMIT");

      res.json(updated.rows[0]);
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Internal server error" });
  }
});

function generateCode(length = 6) {
  const chars =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let result = "";
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

const PORT = process.env.PORT;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
