import express from "express";
import { pool, initDb } from "./db.js";

const app = express();
const PORT = 3000;

async function findSuperThreadById(superThreadId) {
  const id = Number(superThreadId);
  if (!Number.isInteger(id) || id <= 0) {
    return null;
  }
  const superThread = await pool.query(
    `
    SELECT *
    FROM superthreads st
    WHERE st.id = $1
    `,
    [id],
  );

  return superThread.rows[0] ?? null;
}

app.use(express.json());

app.use(express.static("public"));

app.get("/api/subthreads", async (req, res) => {
  try {
    const page = Math.max(parseInt(req.query.page, 10) || 1, 1);
    const limit = Math.max(parseInt(req.query.limit, 10) || 20, 1);
    const superThreadId = req.query.superThread
      ? parseInt(req.query.superThread, 10)
      : null;
    const offset = (page - 1) * limit;

    if (superThreadId == null || Number.isNaN(superThreadId)) {
      return res.json({ subThreads: [], totalPages: 0 });
    }

    const countResult = await pool.query(
      `
    SELECT COUNT(*)::int AS total
    FROM subthreads
    WHERE super_thread_id = $1
  `,
      [superThreadId],
    );

    const total = countResult.rows[0].total;

    const postResult = await pool.query(
      `
    SELECT id, super_thread_id AS "superThreadId", title, body, author, topic
    FROM subthreads
    WHERE super_thread_id = $1
    ORDER BY id DESC
    LIMIT $2 OFFSET $3
  `,
      [superThreadId, limit + 1, offset],
    );

    const hasMore =  postResult.rows.length > limit;
    const subThreads = postResult.rows.slice(0, limit);

    res.json({
      subThreads,
      hasMore,
    });
  } catch (err) {
    console.error(err);
    res.status(500).json({ eror: "Failed to load subthreads" });
  }
});

app.post("/api/subthreads", async (req, res) => {
  const { superThreadId, title, topic, body } = req.body ?? {};

  const parsedSuperThreadId = Number(superThreadId);
  const cleanTitle = typeof title === "string" ? title.trim() : "";
  const cleanTopic =
    typeof topic === "string" && topic.trim() ? topic.trim() : null;
  const cleanBody =
    typeof body === "string" && body.trim() ? body.trim() : null;

  if (!Number.isInteger(parsedSuperThreadId) || parsedSuperThreadId <= 0) {
    return res
      .status(400)
      .json({ error: "A valid superThreadId is required." });
  }
  if (!cleanTitle) {
    return res.status(400).json({ error: "Title is required." });
  }

  const superThread = await findSuperThreadById(parsedSuperThreadId);
  if (!superThread) {
    return res.status(404).json({ error: "Superthread not found." });
  }

  const insertResult = await pool.query(
    `
        INSERT INTO subthreads (super_thread_id, title, body, topic)
        VALUES ($1, $2, $3, $4)
        RETURNING id, super_thread_id AS "superThreadId", title, body
      `,
    [parsedSuperThreadId, cleanTitle, cleanBody, cleanTopic],
  );

  return res.status(201).json({ subThread: insertResult.rows[0] });
});

app.post("/api/superthreads", (req, res) => {
  const title = req.body.title;
  const newSuperThread = { id: Date.now(), title, subThreads: [] };
  subThreads.unshift(newSuperThread);
  res.status(201).json(newPost);
});

// app.get("/api/superthreads", (req, res) => {
//   res.json({ superthreads });
// });

app.get("/api/superthreads", async (req, res) => {
  try {
    const { rows } = await pool.query(`
        SELECT
          st.id,
          st.title,
          COUNT(sub.id)::int AS "numSubThreads"
        FROM superthreads st
        LEFT JOIN subthreads sub ON sub.super_thread_id = st.id
        GROUP BY st.id
        ORDER BY st.id, st.title ASC
      `);
    res.json({ superthreads: rows });
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Failed to load superthreads" });
  }
});

await initDb();
app.listen(PORT, () => {
  console.log(`Server running at http://localhost:${PORT}`);
});
